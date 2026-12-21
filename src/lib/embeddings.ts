// Embeddings for the knowledge base: each text becomes a vector that sits near
// texts of similar meaning. Voyage AI over plain fetch. It imports neither
// `server-only` nor `@/lib/config`, because the terminal scripts load it as
// plain Node; the key comes in as a parameter.
import { z } from "zod";

export type Embedder = {
  model: string;
  /** One vector per text, in order. */
  embed(texts: string[], kind: "document" | "query"): Promise<number[][]>;
};

const URL = "https://api.voyageai.com/v1/embeddings";
const MODEL = "voyage-3.5";
/** Part of the schema too: chunks.embedding is vector(1024). */
export const DIMENSIONS = 1024;
/** Texts per request, far below the API's limits for sections this short. */
const BATCH = 128;
const TIMEOUT_MS = 30_000;

const ResponseSchema = z.object({
  data: z.array(
    z.object({
      index: z.number().int(),
      embedding: z.array(z.number()).length(DIMENSIONS),
    }),
  ),
});

/** Voyage AI's voyage-3.5, or undefined without a key. */
export function voyage(
  key: string | undefined,
  fetch: typeof globalThis.fetch = globalThis.fetch,
): Embedder | undefined {
  if (!key) return undefined;

  async function embedBatch(
    input: string[],
    kind: "document" | "query",
  ): Promise<number[][]> {
    let response: Response;
    try {
      response = await fetch(URL, {
        method: "POST",
        headers: {
          authorization: `Bearer ${key}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: MODEL,
          input,
          input_type: kind,
          output_dimension: DIMENSIONS,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      // Not the original error: for a key that isn't a valid header value,
      // fetch puts the whole header, key included, in its message.
      throw new Error("Voyage AI could not be reached.");
    }
    if (!response.ok) {
      throw new Error(`Voyage AI answered with status ${response.status}.`);
    }
    const parsed = ResponseSchema.safeParse(
      await response.json().catch(() => undefined),
    );
    const vectors: number[][] = [];
    if (parsed.success) {
      for (const { index, embedding } of parsed.data.data) {
        vectors[index] = embedding;
      }
    }
    if (input.some((_, i) => vectors[i] === undefined)) {
      throw new Error("Voyage AI sent a response in an unexpected shape.");
    }
    return vectors;
  }

  return {
    model: MODEL,
    async embed(texts, kind) {
      const vectors: number[][] = [];
      for (let i = 0; i < texts.length; i += BATCH) {
        vectors.push(...(await embedBatch(texts.slice(i, i + BATCH), kind)));
      }
      return vectors;
    },
  };
}
