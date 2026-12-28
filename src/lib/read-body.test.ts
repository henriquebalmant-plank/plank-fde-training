import { expect, test, vi } from "vitest";

import { readBody, readBytes } from "@/lib/read-body";

function post(body?: BodyInit) {
  return new Request("http://localhost", {
    method: "POST",
    body,
    // Node needs this to send a stream.
    ...{ duplex: "half" },
  });
}

test("returns an empty string when there is no body", async () => {
  expect(await readBody(post(), 10)).toBe("");
});

test("counts bytes, not characters", async () => {
  // "é" is 2 bytes in UTF-8.
  expect(await readBody(post("ééé"), 6)).toBe("ééé");
  expect(await readBody(post("ééé"), 5)).toBeNull();
});

test("joins a character split across two chunks", async () => {
  const [first, second] = new TextEncoder().encode("é");
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([first]));
      controller.enqueue(new Uint8Array([second]));
      controller.close();
    },
  });
  expect(await readBody(post(stream), 10)).toBe("é");
});

test("stops reading once the limit is passed", async () => {
  const cancel = vi.fn();
  const stream = new ReadableStream({
    pull: (controller) => controller.enqueue(new Uint8Array(4)),
    cancel,
  });
  expect(await readBody(post(stream), 10)).toBeNull();
  expect(cancel).toHaveBeenCalled();
});

test("returns null when the stream can't be cancelled", async () => {
  const stream = new ReadableStream({
    pull: (controller) => controller.enqueue(new Uint8Array(4)),
    cancel: () => {
      throw new Error("cancel failed");
    },
  });
  await expect(readBytes(post(stream), 10)).resolves.toBeNull();
});

test("still reports a body that breaks off", async () => {
  const stream = new ReadableStream({
    pull: (controller) => controller.error(new Error("connection lost")),
  });
  await expect(readBytes(post(stream), 10)).rejects.toThrow("connection lost");
});

test("reads bytes that aren't text", async () => {
  const bytes = new Uint8Array([0x25, 0xff, 0x00]);
  expect(Uint8Array.from((await readBytes(post(bytes), 3))!)).toEqual(bytes);
  expect(await readBytes(post(bytes), 2)).toBeNull();
});
