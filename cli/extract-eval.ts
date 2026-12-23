// Reads the 18 sample documents in content/eval/documents and compares each
// one's kind and fields with expected.json. Prints a Markdown table. Run it
// with `pnpm extract:eval`, which is:
//   node --env-file-if-exists=.env.local --import tsx cli/extract-eval.ts
//
// It runs as plain Node, outside Next.js, where src/lib/config.ts can't load,
// so cli/models.ts reads the keys and ROUTES. It needs Chrome, which prints the
// invoices to PDF and the other HTML documents to images.
import { wrapLanguageModel } from "ai";

import {
  expectedDocuments,
  readDocument,
  tableRow,
  withPage,
} from "../src/lib/eval-documents";
import { costOf, type Usage } from "../src/lib/providers";
import { modelFor } from "./models";

const percent = (right: number, all: number) =>
  `${right}/${all} (${((100 * right) / all).toFixed(1)}%)`;

async function main() {
  const usage: Usage = { inputTokens: 0, outputTokens: 0 };
  // Counts the tokens of every call, since the functions return only records.
  const model = wrapLanguageModel({
    model: modelFor("extract"),
    middleware: {
      specificationVersion: "v4",
      async wrapGenerate({ doGenerate }) {
        const result = await doGenerate();
        usage.inputTokens += result.usage.inputTokens.total ?? 0;
        usage.outputTokens += result.usage.outputTokens.total ?? 0;
        return result;
      },
    },
  });

  const documents = await expectedDocuments();
  const kinds = { right: 0, all: 0 };
  const fields = { right: 0, all: 0 };

  await withPage(async (page) => {
    console.log("| Document | Kind | Fields right | Attempts | Misses |");
    console.log("| --- | --- | --- | --- | --- |");
    for (const [file, expected] of documents) {
      // A failure is printed in the row and counts as misses; the rest go on.
      const result = await readDocument(file, expected, page, model);
      if (result.failure) process.exitCode = 1;
      kinds.all += 1;
      if (result.kind === expected.kind) kinds.right += 1;
      fields.all += result.fields;
      fields.right += result.right;
      console.log(tableRow(file, result));
    }
  });

  console.log(`\nKinds right: ${percent(kinds.right, kinds.all)}`);
  console.log(`Fields right: ${percent(fields.right, fields.all)}`);
  const [input, output] = [usage.inputTokens, usage.outputTokens].map((n) =>
    n.toLocaleString("en-US"),
  );
  console.log(
    `${model.modelId}: ${input} tokens in, ${output} out, $${costOf(model.modelId, usage).toFixed(4)}`,
  );
}

main().catch((error: unknown) => {
  console.error(
    `Error: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
