// Writes the code of every entity described in content/entities/. Run it with
// `pnpm generate` after changing a description, which is:
//   node --import tsx cli/generate.ts [--check]
//
// It also removes the generated files that no description asks for. With
// --check it writes nothing, and exits 1 when a file isn't what its description
// gives. It only ever replaces or deletes a file that starts with its own
// header, so a file someone wrote is safe.
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { format, resolveConfig } from "prettier";
import { z } from "zod";

import { generate, HEADER, type Files } from "../src/lib/entity-generator";
import { EntitySchema, type Entity } from "../src/lib/entity-model";

const ENTITIES = "content/entities";

async function readEntities(root: string): Promise<Entity[]> {
  const names = (await readdir(path.join(root, ENTITIES)))
    .filter((name) => name.endsWith(".json"))
    .sort();
  return Promise.all(
    names.map(async (file) => {
      const text = await readFile(path.join(root, ENTITIES, file), "utf8");
      try {
        const parsed = EntitySchema.safeParse(JSON.parse(text));
        if (!parsed.success) throw new Error(z.prettifyError(parsed.error));
        if (file !== `${parsed.data.name}.json`) {
          throw new Error(`Name the file ${parsed.data.name}.json.`);
        }
        return parsed.data;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new Error(`${ENTITIES}/${file}: ${reason}`);
      }
    }),
  );
}

/** The tables that src/lib/schema.ts makes itself. */
async function writtenTables(root: string): Promise<string[]> {
  const text = await readFile(path.join(root, "src/lib/schema.ts"), "utf8");
  return [...text.matchAll(/create table if not exists (\w+)/g)].map(
    ([, table]) => table,
  );
}

/** Every generated file, formatted as the repository formats its own. */
async function planned(root: string): Promise<Files> {
  const files = generate(await readEntities(root), await writtenTables(root));
  for (const [file, text] of files) {
    const filepath = path.join(root, file);
    const config = await resolveConfig(filepath);
    files.set(file, await format(text, { ...config, filepath }));
  }
  return files;
}

const read = (root: string, file: string) =>
  readFile(path.join(root, file), "utf8").catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    },
  );

/** Files in src/ that start with the header. */
async function generatedFiles(root: string): Promise<string[]> {
  const entries = await readdir(path.join(root, "src"), {
    recursive: true,
    withFileTypes: true,
  });
  const files = entries
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
    .map((entry) =>
      path.relative(root, path.join(entry.parentPath, entry.name)),
    );
  const texts = await Promise.all(files.map((file) => read(root, file)));
  return files.filter((_, index) => texts[index]?.startsWith(HEADER));
}

type Difference = {
  file: string;
  problem: "missing" | "differs" | "written by hand" | "no description";
};

async function compare(root: string, files: Files): Promise<Difference[]> {
  const differences: Difference[] = [];
  for (const [file, text] of files) {
    const current = await read(root, file);
    if (current === text) continue;
    let problem: Difference["problem"] = "differs";
    if (current === undefined) problem = "missing";
    else if (!current.startsWith(HEADER)) problem = "written by hand";
    differences.push({ file, problem });
  }
  for (const file of await generatedFiles(root)) {
    if (!files.has(file)) differences.push({ file, problem: "no description" });
  }
  return differences;
}

/** The files that aren't what the descriptions give. */
export const check = async (root: string) => compare(root, await planned(root));

/** Writes and removes files until `check` finds nothing, and says which. */
export async function write(
  root: string,
): Promise<{ written: string[]; removed: string[] }> {
  const files = await planned(root);
  const differences = await compare(root, files);

  const byHand = differences.find(
    ({ problem }) => problem === "written by hand",
  );
  if (byHand) {
    throw new Error(
      `${byHand.file} doesn't start with the generator's header, so it stays. Move it, or delete it to generate it.`,
    );
  }

  const written: string[] = [];
  const removed: string[] = [];
  for (const { file, problem } of differences) {
    const target = path.join(root, file);
    if (problem === "no description") {
      await rm(target);
      removed.push(file);
    } else {
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, files.get(file)!);
      written.push(file);
    }
  }
  return { written, removed };
}

async function main() {
  const { values } = parseArgs({ options: { check: { type: "boolean" } } });
  const root = process.cwd();
  if (values.check) {
    const differences = await check(root);
    if (differences.length === 0) return;
    for (const { file, problem } of differences) {
      console.error(`${file}: ${problem}`);
    }
    throw new Error(
      "Generated files don't match content/entities. Change the description, not the file, then run pnpm generate.",
    );
  }
  const { written, removed } = await write(root);
  for (const file of written) console.log(`Wrote ${file}`);
  for (const file of removed) console.log(`Removed ${file}`);
  if (written.length + removed.length === 0) console.log("Nothing to change.");
}

// Not when a test imports this file.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(
      `Error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  });
}
