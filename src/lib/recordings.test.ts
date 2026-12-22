import { beforeEach, describe, expect, test } from "vitest";

import { query } from "@/lib/db";
import { getRecording, listRecordings, saveRecording } from "@/lib/recordings";
import { createRequest } from "@/lib/requests";

const recording = {
  name: "station-4.mp4",
  seconds: 42.5,
  scenes: [
    { at: 0, text: 'A printer labelled "Station 4"' },
    { at: 2, text: "A person opens the lid" },
  ],
  summary: "0:00-0:02: A printer.\n0:02-0:42: A person opens the lid.",
};

async function storedRequestId(): Promise<string> {
  const result = await createRequest({
    title: "Blank labels",
    details: "The printer at station 4 prints blank labels.",
    team: "operations",
  });
  if (!result.success) throw new Error("setup failed");
  return result.request.id;
}

beforeEach(async () => {
  // Recordings go with their requests.
  await query("delete from requests");
});

describe("recordings", () => {
  test("keeps the scenes as an array, not as a string", async () => {
    const id = await storedRequestId();

    const saved = await saveRecording(id, recording);

    expect(saved).toMatchObject({ requestId: id, ...recording });
    expect(saved.createdAt).toBeInstanceOf(Date);
    expect(
      await query("select jsonb_typeof(scenes) as type from recordings"),
    ).toEqual([{ type: "array" }]);
  });

  test("keeps an empty list of scenes", async () => {
    const id = await storedRequestId();

    const saved = await saveRecording(id, { ...recording, scenes: [] });

    expect(saved.scenes).toEqual([]);
  });

  test("lists only the request's own, newest first", async () => {
    const id = await storedRequestId();
    const other = await storedRequestId();
    const first = await saveRecording(id, recording);
    const second = await saveRecording(id, recording);
    await saveRecording(other, recording);

    expect(await listRecordings(id)).toEqual([second, first]);
    expect(await listRecordings("no-such-id")).toEqual([]);
  });

  test("gets one by its id", async () => {
    const saved = await saveRecording(await storedRequestId(), recording);

    expect(await getRecording(saved.id)).toEqual(saved);
    expect(await getRecording("999999")).toBeUndefined();
    expect(await getRecording("no-such-id")).toBeUndefined();
    expect(await getRecording("9".repeat(30))).toBeUndefined();
  });

  test("are deleted with their request", async () => {
    const id = await storedRequestId();
    await saveRecording(id, recording);

    await query("delete from requests where id = $1", [id]);

    expect(await query("select id from recordings")).toEqual([]);
  });
});
