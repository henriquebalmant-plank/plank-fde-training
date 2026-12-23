import { beforeEach, describe, expect, test } from "vitest";

import { query } from "@/lib/db";
import {
  discard,
  fileOf,
  getItem,
  listInbox,
  receive,
  updateItem,
  waitingSince,
} from "@/lib/inbox";
import { createRequest } from "@/lib/requests";

const file = {
  name: "invoice-1.pdf",
  mediaType: "application/pdf" as const,
  data: new TextEncoder().encode("%PDF-1.7"),
};

const letter = {
  from: "Northwind Clinic",
  to: null,
  date: "2026-12-01",
  subject: "Opening hours",
  summary: "The clinic opens at 9.",
  fields: [],
  requested: [],
};

const receiveNamed = (name: string) => receive({ ...file, name });

/** Moves a document's arrival, and its last change, into the past. */
const backdate = (id: string, hours: number) =>
  query(
    `update inbox set created_at = now() - $2 * interval '1 hour',
       updated_at = now() - $2 * interval '1 hour' where id = $1`,
    [id, hours],
  );

beforeEach(async () => {
  await query("delete from inbox");
  await query("delete from requests");
});

describe("receive and fileOf", () => {
  test("keep the document as received, with nothing read yet", async () => {
    const item = await receive(file);

    expect(item).toEqual({
      id: expect.any(String),
      name: "invoice-1.pdf",
      mediaType: "application/pdf",
      status: "received",
      kind: null,
      record: null,
      confidence: null,
      review: [],
      requestId: null,
      requestTitle: null,
      error: null,
      createdAt: expect.any(Date),
      updatedAt: expect.any(Date),
    });
    expect(await getItem(item.id)).toEqual(item);
  });

  test("give back every byte unchanged, as a plain Uint8Array", async () => {
    // Every byte value, from a view that doesn't start at its buffer's start.
    const all = Uint8Array.from({ length: 1034 }, (_, i) => (i - 10) & 255);
    const data = all.subarray(10);
    const { id } = await receive({ ...file, mediaType: "image/png", data });

    const source = await fileOf(id);

    expect(source).toEqual({
      kind: "file",
      data: new Uint8Array(data),
      mediaType: "image/png",
    });
    expect(source?.data.constructor).toBe(Uint8Array);
  });
});

describe("updateItem", () => {
  test.each([
    { status: "awaiting_review" as const },
    { kind: "letter" as const },
    { record: letter },
    { confidence: { subject: 0.4 } },
    { review: ["subject"] },
    { error: "The file is damaged." },
  ])("changes only the field given: %o", async (changes) => {
    const item = await receive(file);
    await backdate(item.id, 1);
    const before = await getItem(item.id);

    await updateItem(item.id, changes);

    const after = await getItem(item.id);
    expect(after).toEqual({
      ...before,
      ...changes,
      updatedAt: expect.any(Date),
    });
    expect(after!.updatedAt.getTime()).toBeGreaterThan(
      before!.updatedAt.getTime(),
    );
  });

  test("links a request, whose title comes with the item", async () => {
    const created = await createRequest({
      title: "Reply to Northwind Clinic",
      details: "It asks for an answer.",
      team: "operations",
    });
    if (!created.success) throw new Error("setup failed");
    const { id } = await receive(file);

    await updateItem(id, { status: "stored", requestId: created.request.id });

    const linked = {
      status: "stored",
      requestId: created.request.id,
      requestTitle: "Reply to Northwind Clinic",
    };
    expect(await getItem(id)).toMatchObject(linked);
    expect(await listInbox()).toMatchObject([linked]);

    // The document outlives its request.
    await query("delete from requests");
    expect(await getItem(id)).toMatchObject({
      status: "stored",
      requestId: null,
      requestTitle: null,
    });
  });

  test("clears a field given as null, and skips one left undefined", async () => {
    const { id } = await receive(file);
    await updateItem(id, { error: "Too slow.", record: letter });

    await updateItem(id, { error: null, record: undefined });

    expect(await getItem(id)).toMatchObject({ error: null, record: letter });
  });

  test("keeps objects and arrays, not strings", async () => {
    const { id } = await receive(file);
    await updateItem(id, {
      record: letter,
      confidence: { subject: 0.4 },
      review: ["subject"],
    });

    expect(
      await query(
        `select jsonb_typeof(record) as record,
           jsonb_typeof(confidence) as confidence,
           jsonb_typeof(review) as review from inbox`,
      ),
    ).toEqual([{ record: "object", confidence: "object", review: "array" }]);
  });

  test("ignores a key that isn't a field it sets", async () => {
    const { id } = await receive(file);
    const before = await getItem(id);

    await updateItem(id, { "name = 'x' --": 1, name: "other.pdf" } as object);

    expect(await getItem(id)).toEqual(before);
  });
});

describe("a record", () => {
  test("has its fields in the schema's order, which jsonb loses", async () => {
    const { id } = await receive(file);
    await updateItem(id, { kind: "letter", record: letter });

    const [row] = await query<{ record: object }>("select record from inbox");
    expect(Object.keys(row.record)).not.toEqual(Object.keys(letter));

    const item = await getItem(id);
    expect(Object.keys(item!.record!)).toEqual(Object.keys(letter));
  });

  test("that doesn't fit its kind is given as it is", async () => {
    const { id } = await receive(file);
    await updateItem(id, { kind: "invoice", record: letter });

    expect(await getItem(id)).toMatchObject({ record: letter });
  });
});

test("discard deletes the documents given and no others", async () => {
  const first = await receiveNamed("first.pdf");
  const second = await receiveNamed("second.pdf");
  const kept = await receiveNamed("kept.pdf");

  await discard([first.id, second.id, crypto.randomUUID(), "not-a-uuid"]);
  await discard([]);

  expect(await listInbox()).toEqual([kept]);
});

test("listInbox gives the newest first, up to the limit", async () => {
  const [oldest, middle, newest] = [
    await receiveNamed("oldest.pdf"),
    await receiveNamed("middle.pdf"),
    await receiveNamed("newest.pdf"),
  ];
  const names = async (limit?: number) =>
    (await listInbox(limit)).map(({ name }) => name);

  // Received at one moment, the later insert comes first.
  await query("update inbox set created_at = now()");
  expect(await names()).toEqual([newest.name, middle.name, oldest.name]);

  await backdate(newest.id, 5);
  expect(await names()).toEqual([middle.name, oldest.name, newest.name]);
  expect(await names(1)).toEqual([middle.name]);

  await query(
    `insert into inbox (name, media_type, bytes)
     select 'more.pdf', 'application/pdf', '' from generate_series(1, 60)`,
  );
  expect(await listInbox()).toHaveLength(50);
});

test("waitingSince gives old documents waiting for review, oldest first", async () => {
  for (const [name, status, hours] of [
    ["day-old.pdf", "awaiting_review", 25],
    ["recent.pdf", "awaiting_review", 23],
    ["days-old.pdf", "awaiting_review", 72],
    ["filed.pdf", "stored", 72],
  ] as const) {
    const { id } = await receiveNamed(name);
    await updateItem(id, { status });
    await backdate(id, hours);
  }

  const names = (await waitingSince(24)).map(({ name }) => name);
  expect(names).toEqual(["days-old.pdf", "day-old.pdf"]);
});

test.each([crypto.randomUUID(), "not-a-uuid"])(
  "an unknown or malformed id finds nothing: %s",
  async (id) => {
    const item = await receive(file);

    expect(await getItem(id)).toBeUndefined();
    expect(await fileOf(id)).toBeUndefined();
    await updateItem(id, { status: "failed" });

    expect(await listInbox()).toEqual([item]);
  },
);
