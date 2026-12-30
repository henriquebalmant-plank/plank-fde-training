import { beforeEach, describe, expect, test, vi } from "vitest";

import * as knowledge from "./knowledge";
import {
  MAX_GREP_CHARS,
  MAX_GREP_LINES,
  customerSections,
  knowledgeTools,
} from "./knowledge-tools";
import { query as db } from "./db";
import { actingAs } from "./fixtures/acting";
import { runTool } from "./tools";

const all = actingAs("viewer", knowledgeTools({ db }));
const customer = knowledgeTools({ db, sections: customerSections });

async function run(tools: typeof all, name: string, input: object) {
  const { result, failed } = await runTool(tools, name, input);
  expect(result).not.toBe("");
  return { result, failed };
}

/** The result of a call that worked. */
async function ok(tools: typeof all, name: string, input: object) {
  const { result, failed } = await run(tools, name, input);
  expect(failed, result).toBe(false);
  return result;
}

/** Tools that can't see the policies, which are really there. */
const scoped = knowledgeTools({ db, sections: ["faq"] });
const hidden = "policies/refunds";

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("find", () => {
  test("gives the best sections as path#heading with scores, and the mode", async () => {
    const lines = (
      await ok(all, "find", { query: "refund approval limits" })
    ).split("\n");
    expect(lines[0]).toBe("Searched by words. Best first:");
    expect(lines[1]).toMatch(
      /^policies\/refunds#Approval limits \(score \d+\.\d{3}\)$/,
    );
    expect(lines.length).toBeLessThanOrEqual(11);
  });

  test("searches only the allowed sections", async () => {
    const query = "refund approval limits";
    expect(await ok(all, "find", { query })).toContain(`${hidden}#`);
    expect((await run(scoped, "find", { query })).result).not.toContain(
      "policies",
    );
  });

  test("says so when nothing matches", async () => {
    expect(await ok(all, "find", { query: "zzqx" })).toMatch(
      /^Nothing matches "zzqx" \(searched by words\)/,
    );
  });
});

describe("ls", () => {
  test("at the root, lists the allowed sections", async () => {
    expect(await ok(all, "ls", {})).toBe(
      "policies/\nmanuals/\nit/\nfaq/\npeople/",
    );
    for (const path of ["", "/", "."]) {
      expect(await ok(customer, "ls", { path })).toBe("faq/\npolicies/");
    }
  });

  test("for a section, lists its documents", async () => {
    const result = await ok(customer, "ls", { path: "policies/" });
    expect(result.split("\n")).toContain("policies/refunds: Refunds");
  });

  test("for a document, lists its headings", async () => {
    expect(await ok(all, "ls", { path: "policies/refunds" })).toContain(
      "policies/refunds#Approval limits",
    );
  });
});

describe("cat", () => {
  test("reads one section, whatever the heading's case", async () => {
    for (const path of [
      "policies/refunds#Approval limits",
      "/policies/refunds## approval limits",
    ]) {
      const result = await ok(customer, "cat", { path });
      expect(result).toContain("policies/refunds#Approval limits");
      expect(result).toContain("$200");
      expect(result).not.toContain("charged twice");
    }
  });

  test("reads a whole document, with its owner", async () => {
    const result = await ok(customer, "cat", { path: "policies/refunds" });
    expect(result).toContain("owner: operations");
    expect(result).toContain("$200");
    expect(result).toContain("charged twice");
  });

  test("lists the headings when the heading is wrong", async () => {
    const { result, failed } = await run(all, "cat", {
      path: "policies/refunds#Limits",
    });
    expect(failed).toBe(true);
    expect(result).toContain('policies/refunds has no heading "Limits"');
    expect(result).toContain("policies/refunds#Approval limits");
  });
});

describe("grep", () => {
  test("gives matching lines with path and heading", async () => {
    expect(await ok(all, "grep", { pattern: "\\$200" })).toContain(
      "policies/refunds#Approval limits: - Up to $200 per refund",
    );
  });

  test("searches one document when asked", async () => {
    const result = await ok(all, "grep", {
      pattern: "approv",
      path: "policies/refunds",
    });
    for (const line of result.split("\n")) {
      expect(line).toMatch(/^policies\/refunds#/);
    }
  });

  test("greps only the heading named in the path", async () => {
    const result = await ok(all, "grep", {
      pattern: "refund",
      path: "policies/refunds#Approval limits",
    });
    for (const line of result.split("\n")) {
      expect(line).toMatch(/^policies\/refunds#Approval limits:/);
    }
  });

  test("greps one section when the path is a section", async () => {
    const result = await ok(all, "grep", {
      pattern: "refund",
      path: "policies",
    });
    for (const line of result.split("\n")) {
      expect(line).toMatch(/^policies\//);
    }
  });

  test("lists the headings when grep's heading is wrong", async () => {
    const { result, failed } = await run(all, "grep", {
      pattern: "refund",
      path: "policies/refunds#Limits",
    });
    expect(failed).toBe(true);
    expect(result).toContain('policies/refunds has no heading "Limits"');
    expect(result).toContain("policies/refunds#Approval limits");
  });

  test("searches only the allowed sections", async () => {
    const grep = vi.spyOn(knowledge, "grep");
    const pattern = "support lead approves";
    expect(await ok(all, "grep", { pattern })).toContain(`${hidden}#`);
    expect(await ok(scoped, "grep", { pattern })).not.toContain("policies");
    expect(grep).toHaveBeenLastCalledWith(pattern, {
      path: undefined,
      sections: ["faq"],
    });
  });

  test("says so when nothing matches, and passes on a bad pattern", async () => {
    expect(await ok(all, "grep", { pattern: "zzqx" })).toBe(
      "No line matches zzqx.",
    );
    expect((await run(all, "grep", { pattern: "(" })).failed).toBe(true);
  });

  test.each([
    ["lines", 200, "short"],
    ["characters", 20, "x".repeat(1_000)],
  ])("caps the %s and says so", async (_what, count, line) => {
    vi.spyOn(knowledge, "grep").mockResolvedValue(
      Array.from({ length: count }, () => ({
        path: "policies/refunds",
        heading: "Approval limits",
        line,
      })),
    );
    const lines = (await ok(all, "grep", { pattern: "x" })).split("\n");
    const notice = lines.pop();
    expect(lines.length).toBeLessThanOrEqual(MAX_GREP_LINES);
    expect(lines.join("").length).toBeLessThanOrEqual(MAX_GREP_CHARS);
    expect(notice).toBe(
      `[cut: ${lines.length} of ${count} matching lines shown; use a narrower pattern or one document]`,
    );
  });
});

describe("a path outside the sections", () => {
  test.each([
    ["ls", (path: string) => ({ path })],
    ["cat", (path: string) => ({ path })],
    ["grep", (path: string) => ({ pattern: ".", path })],
  ])("fails in %s exactly like a wrong path", async (name, input) => {
    // Really there, and open to the tools that may see it.
    await ok(all, name, input(hidden));
    for (const path of [hidden, "policies", "policies/nope", "nope"]) {
      expect(await run(scoped, name, input(path))).toEqual({
        failed: true,
        result: `${name} failed: There is no document at "${path}".`,
      });
    }
    // A heading doesn't give it away either.
    expect((await run(scoped, name, input(`${hidden}#Nope`))).result).toBe(
      `${name} failed: There is no document at "${hidden}".`,
    );
  });

  test("never touches the disk", async () => {
    const read = vi.spyOn(knowledge, "getDocument");
    await run(scoped, "cat", { path: hidden });
    await run(scoped, "cat", { path: "faq/../policies/refunds" });
    expect(read.mock.calls).toEqual([["faq/../policies/refunds"]]);
  });

  test("no description names a section only some callers have", () => {
    for (const { description, input } of customer) {
      const text = `${description} ${JSON.stringify(input.toJSONSchema())}`;
      expect(text).not.toMatch(/\b(people|manuals|it)\//);
    }
  });
});
