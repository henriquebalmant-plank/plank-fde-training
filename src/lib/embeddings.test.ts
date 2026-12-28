import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { DIMENSIONS, voyage } from "./embeddings";

type Body = { input: string[]; [field: string]: unknown };

/** A fake Voyage API: each text's vector starts with the number it holds. */
function fakeVoyage() {
  const requests: { url: string; headers: Headers; body: Body }[] = [];
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const body = JSON.parse(String(init?.body)) as Body;
    requests.push({
      url: String(url),
      headers: new Headers(init?.headers),
      body,
    });
    const data = body.input.map((text, index) => ({
      index,
      embedding: [Number(text), ...Array(DIMENSIONS - 1).fill(0)],
    }));
    // Out of order, so the test shows that `index` decides.
    return Response.json({ data: data.reverse() });
  };
  return { fetch, requests };
}

describe("voyage", () => {
  test("is undefined without a key", () => {
    expect(voyage(undefined)).toBeUndefined();
    expect(voyage("")).toBeUndefined();
  });

  test("sends the model, the size and the kind of text", async () => {
    const { fetch, requests } = fakeVoyage();
    const embedder = voyage("secret", fetch)!;

    await embedder.embed(["1"], "document");
    await embedder.embed(["2"], "query");

    expect(embedder.model).toBe("voyage-3.5");
    expect(requests[0].url).toBe("https://api.voyageai.com/v1/embeddings");
    expect(requests[0].headers.get("authorization")).toBe("Bearer secret");
    expect(requests.map((request) => request.body)).toEqual([
      {
        model: "voyage-3.5",
        input: ["1"],
        input_type: "document",
        output_dimension: 1024,
      },
      {
        model: "voyage-3.5",
        input: ["2"],
        input_type: "query",
        output_dimension: 1024,
      },
    ]);
  });

  test("splits many texts into batches and keeps their order", async () => {
    const { fetch, requests } = fakeVoyage();
    const texts = Array.from({ length: 300 }, (_, i) => String(i));

    const vectors = await voyage("secret", fetch)!.embed(texts, "document");

    expect(requests.map((r) => r.body.input.length)).toEqual([128, 128, 44]);
    expect(vectors.map((vector) => vector[0])).toEqual(texts.map(Number));
  });

  test("reports the status of a refused request", async () => {
    const embedder = voyage("secret", async () =>
      Response.json({ detail: "Bad key: secret" }, { status: 401 }),
    )!;
    await expect(embedder.embed(["1"], "query")).rejects.toThrow(
      /^Voyage AI answered with status 401\.$/,
    );
  });

  describe("a failed request", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    /** Answers with `statuses` in order, then like the fake API. */
    function failingVoyage(...statuses: number[]) {
      const api = fakeVoyage();
      const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
        const status = statuses.shift();
        return status
          ? Response.json({ detail: "no" }, { status })
          : api.fetch(url, init);
      });
      return fetch;
    }

    test("tries once more after a 429 or a 5xx", async () => {
      for (const status of [429, 503]) {
        const fetch = failingVoyage(status);

        const result = expect(
          voyage("secret", fetch)!.embed(["1"], "query"),
        ).resolves.toEqual([expect.arrayContaining([1])]);
        await vi.advanceTimersByTimeAsync(2000);

        await result;
        expect(fetch).toHaveBeenCalledTimes(2);
      }
    });

    test("doesn't retry a refused key", async () => {
      const fetch = failingVoyage(401);

      const result = expect(
        voyage("secret", fetch)!.embed(["1"], "query"),
      ).rejects.toThrow("status 401");
      await vi.advanceTimersByTimeAsync(2000);

      await result;
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    test("gives up after the second failure", async () => {
      const fetch = failingVoyage(503, 503);

      const result = expect(
        voyage("secret", fetch)!.embed(["1"], "query"),
      ).rejects.toThrow("status 503");
      await vi.advanceTimersByTimeAsync(2000);

      await result;
      expect(fetch).toHaveBeenCalledTimes(2);
    });
  });

  test("never puts the key in an error, even a key that can't be sent", async () => {
    // The real fetch refuses the header before it connects.
    const error = await voyage("secret\nkey")!
      .embed(["1"], "query")
      .catch((e: Error) => e);
    expect(error).toEqual(new Error("Voyage AI could not be reached."));
  });

  test.each([
    ["too few vectors", { data: [] }],
    ["a wrong size", { data: [{ index: 0, embedding: [1, 2] }] }],
    ["another shape", { error: "no" }],
  ])("refuses a response with %s", async (_name, body) => {
    const embedder = voyage("secret", async () => Response.json(body))!;
    await expect(embedder.embed(["1"], "query")).rejects.toThrow(
      "unexpected shape",
    );
  });
});
