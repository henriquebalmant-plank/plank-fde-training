// Rebuilds the knowledge base's search index. Run it with
// `pnpm knowledge:index`, which is:
//   node --env-file-if-exists=.env.local --import tsx cli/index-knowledge.ts
//
// It runs as plain Node, outside Next.js, where src/lib/config.ts can't load,
// so it reads VOYAGE_API_KEY itself, and DATABASE_URL through cli/db.ts.
import { voyage } from "../src/lib/embeddings";
import { indexKnowledge } from "../src/lib/knowledge";
import { query } from "./db";

async function main() {
  const embedder = voyage(process.env.VOYAGE_API_KEY);
  try {
    const { documents, chunks } = await indexKnowledge(query, embedder);
    console.log(`Indexed ${documents} documents in ${chunks} chunks.`);
    console.log(
      embedder
        ? `Search ranks by meaning, with ${embedder.model}.`
        : "Search ranks by words: VOYAGE_API_KEY is not set.",
    );
  } finally {
    await query.close();
  }
}

main().catch((error: unknown) => {
  console.error(
    `Error: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
