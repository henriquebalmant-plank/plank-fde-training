import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { check, write } from "./generate";

const vendor = {
  name: "vendor",
  plural: "vendors",
  label: "Vendor",
  access: "employee",
  fields: [{ name: "name", type: "text", required: true }],
};
const MODULE = "src/generated/vendor.ts";
const ROUTE = "src/app/api/admin/vendors/route.ts";

let root: string;
const at = (file: string) => path.join(root, file);
const describeEntity = (entity: { name: string }) =>
  writeFile(at(`content/entities/${entity.name}.json`), JSON.stringify(entity));

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "generate-"));
  await mkdir(at("content/entities"), { recursive: true });
  await mkdir(at("src/lib"), { recursive: true });
  await writeFile(
    at("src/lib/schema.ts"),
    "`create table if not exists notes (`",
  );
  await describeEntity(vendor);
});
afterEach(() => rm(root, { recursive: true }));

describe("pnpm generate", () => {
  test("writes the files, after which the check finds nothing", async () => {
    expect(await check(root)).toContainEqual({
      file: MODULE,
      problem: "missing",
    });

    const { written } = await write(root);

    expect(written).toContain(MODULE);
    expect(await check(root)).toEqual([]);
    expect(await write(root)).toEqual({ written: [], removed: [] });
  });

  test("finds a hand edit, and writes the file again", async () => {
    await write(root);
    const text = await readFile(at(MODULE), "utf8");
    await writeFile(at(MODULE), text.replace("newest", "oldest"));

    expect(await check(root)).toEqual([{ file: MODULE, problem: "differs" }]);
    expect((await write(root)).written).toEqual([MODULE]);
    expect(await readFile(at(MODULE), "utf8")).toBe(text);
  });

  test("removes only its own files when a description changes or goes", async () => {
    await write(root);
    const helper = "src/app/api/admin/vendors/helper.ts";
    await writeFile(at(helper), "export {};\n");

    await describeEntity({ ...vendor, access: "customer" } as typeof vendor);
    expect(await check(root)).toContainEqual({
      file: ROUTE,
      problem: "no description",
    });
    expect((await write(root)).removed).toContain(ROUTE);

    await rm(at("content/entities/vendor.json"));
    expect((await write(root)).removed).toContain(MODULE);
    expect(await readFile(at(helper), "utf8")).toBe("export {};\n");
  });

  test("never replaces a file that lacks its header", async () => {
    await mkdir(path.dirname(at(ROUTE)), { recursive: true });
    await writeFile(at(ROUTE), "// By hand\n");

    await expect(write(root)).rejects.toThrow(ROUTE);
    expect(await readFile(at(ROUTE), "utf8")).toBe("// By hand\n");
    // It stops before it writes any other file.
    expect(await check(root)).toContainEqual({
      file: MODULE,
      problem: "missing",
    });
  });

  test("names the file of a description that it refuses", async () => {
    await describeEntity({ ...vendor, plural: "notes" } as typeof vendor);
    await expect(check(root)).rejects.toThrow('"notes" already exists');

    await describeEntity({ ...vendor, fields: [] } as typeof vendor);
    await expect(check(root)).rejects.toThrow(
      /content\/entities\/vendor\.json: [^]*must be required/,
    );
  });
});
