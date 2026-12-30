import { beforeEach, describe, expect, test, vi } from "vitest";

import { query } from "@/lib/db";
import { signInAs } from "@/lib/fixtures/signed-in";
import { getItem, listInbox, receive, updateItem } from "@/lib/inbox";
import type { InboxStatus } from "@/lib/inbox-model";

import { review, runReminders, uploadDocuments } from "./actions";

const { send, refresh } = vi.hoisted(() => ({
  send: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@/inngest/client", () => ({ inngest: { send } }));
vi.mock("next/headers", async () => {
  const fixture = await import("@/lib/fixtures/signed-in");
  return fixture.nextHeaders;
});
// refresh only works inside a real Server Action.
vi.mock("next/cache", async (original) => ({
  ...(await original<typeof import("next/cache")>()),
  refresh,
}));

const MEGABYTE = 1024 * 1024;

const pdf = (name: string, bytes = 8) =>
  new File([new Uint8Array(bytes)], name, { type: "application/pdf" });

function batch(...files: File[]): FormData {
  const data = new FormData();
  for (const file of files) data.append("documents", file);
  return data;
}

beforeEach(async () => {
  await signInAs("agent");
  await query("delete from inbox");
  send.mockReset();
  refresh.mockReset();
});

describe("uploadDocuments", () => {
  test("keeps each file and sends one event for each, in one call", async () => {
    await uploadDocuments(batch(pdf("a.pdf"), pdf("b.pdf"), pdf("c.pdf")));

    const items = (await listInbox()).reverse();
    expect(items.map(({ name, status }) => [name, status])).toEqual([
      ["a.pdf", "received"],
      ["b.pdf", "received"],
      ["c.pdf", "received"],
    ]);
    expect(send).toHaveBeenCalledOnce();
    // Only the id: the name and the file stay out of the engine.
    expect(send.mock.calls[0][0]).toMatchObject(
      items.map(({ id }) => ({ name: "document/received", data: { id } })),
    );
    expect(refresh).toHaveBeenCalledOnce();
  });

  test("discards the documents and rethrows when the events aren't sent", async () => {
    send.mockRejectedValue(new Error("The engine is down."));

    await expect(
      uploadDocuments(batch(pdf("a.pdf"), pdf("b.pdf"))),
    ).rejects.toThrow("The engine is down.");

    expect(await listInbox()).toEqual([]);
    expect(refresh).not.toHaveBeenCalled();
  });

  test("skips a file it can't read and keeps the others", async () => {
    const note = new File(["Hello"], "note.txt", { type: "text/plain" });

    await uploadDocuments(batch(note, pdf("a.pdf")));

    expect((await listInbox()).map(({ name }) => name)).toEqual(["a.pdf"]);
    expect(send.mock.calls[0][0]).toHaveLength(1);
  });

  test.each([
    ["nothing", batch()],
    ["11 files", batch(...Array.from({ length: 11 }, () => pdf("a.pdf")))],
    [
      "files over 4 MB together",
      batch(pdf("a.pdf", 2 * MEGABYTE), pdf("b.pdf", 2 * MEGABYTE + 1)),
    ],
    ["text instead of a file", formDataOf("documents", "a.pdf")],
  ])("stores and sends nothing for %s", async (_, formData) => {
    await uploadDocuments(formData);

    expect(await listInbox()).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });
});

function formDataOf(name: string, value: string): FormData {
  const data = new FormData();
  data.append(name, value);
  return data;
}

describe("review", () => {
  async function document(status: InboxStatus): Promise<string> {
    const { id } = await receive({
      name: "a.pdf",
      mediaType: "application/pdf",
      data: new Uint8Array(8),
    });
    await updateItem(id, { status });
    return id;
  }

  test.each(["approved", "rejected"])(
    "sends %s to the run",
    async (decision) => {
      const id = await document("awaiting_review");

      await review(id, decision);

      expect(send).toHaveBeenCalledOnce();
      expect(send.mock.calls[0][0]).toMatchObject({
        name: "document/reviewed",
        data: { id, decision },
      });
      expect(refresh).toHaveBeenCalledOnce();
      // The run changes the status, not the button.
      expect((await getItem(id))?.status).toBe("awaiting_review");
    },
  );

  test.each(["received", "stored", "rejected", "expired"] as const)(
    "sends nothing for a document that is %s",
    async (status) => {
      await review(await document(status), "approved");

      expect(send).not.toHaveBeenCalled();
      // The page was out of date, so it shows the status again.
      expect(refresh).toHaveBeenCalledOnce();
    },
  );

  test("refuses an unknown decision, a bad id and an unknown document", async () => {
    await review(await document("awaiting_review"), "maybe");
    await review("1", "approved");
    await review("00000000-0000-4000-8000-000000000000", "approved");

    expect(send).not.toHaveBeenCalled();
  });
});

test("runReminders asks for the reminders and refreshes the page", async () => {
  await runReminders();

  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0][0]).toMatchObject({ name: "reminders/requested" });
  expect(refresh).toHaveBeenCalledOnce();
});
