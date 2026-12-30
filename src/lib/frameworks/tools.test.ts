import { describe, expect, test, vi } from "vitest";

import { query as db } from "../db";
import { actingAs } from "../fixtures/acting";
import { inputSchema } from "../tool";
import { runTool } from "../tools";
import { BRAVE_SEARCH_URL } from "../tools/web";
import { Notebook, researchTools, type ToolOptions } from "./tools";

function setUp(options: Partial<ToolOptions> = {}) {
  const notebook = new Notebook();
  const tools = actingAs(
    "viewer",
    researchTools(notebook, { knowledge: { db }, ...options }),
  );
  return {
    notebook,
    tools,
    run: (name: string, input: object) => runTool(tools, name, input),
  };
}

test("the tools come in a fixed order, with every field required", () => {
  for (const braveKey of [undefined, "key"]) {
    const { tools } = setUp({ braveKey });
    expect(tools.map(({ name }) => name)).toEqual([
      "web_search",
      "read_url",
      "save_finding",
      "write_report",
    ]);
    for (const tool of tools) {
      const { properties, required } = inputSchema(tool);
      expect(required).toEqual(Object.keys(properties as object));
    }
  }
});

describe("without a Brave key", () => {
  test("a search finds a document, and read_url opens its address", async () => {
    const { run } = setUp();
    const search = await run("web_search", { query: "refund approval limits" });
    expect(search.failed).toBe(false);
    const [title, address, section] = search.result.split("\n");
    expect(title).toBe("1. Refunds");
    expect(address).toBe("knowledge://policies/refunds");
    expect(section).toBe("Section: Approval limits");

    const read = await run("read_url", { url: address });
    expect(read.failed).toBe(false);
    expect(read.result).toMatch(/^# Refunds\n\n/);
    expect(read.result).toContain("Above $1,000, finance also approves it.");
  });

  test("a search that matches nothing says so", async () => {
    const { result, failed } = await setUp().run("web_search", {
      query: "zzqx",
    });
    expect(failed).toBe(false);
    expect(result).toBe('Nothing matches "zzqx". Try other words.');
  });

  test("a search and a read stay in the allowed sections", async () => {
    const { run } = setUp({ knowledge: { db, sections: ["faq"] } });
    const { result } = await run("web_search", { query: "refund approval" });
    expect(result).toContain("knowledge://faq/");
    expect(result).not.toContain("knowledge://policies/");
    const read = await run("read_url", { url: "knowledge://policies/refunds" });
    expect(read.failed).toBe(true);
    expect(read.result).toContain("There is no document at");
  });
});

test("with a Brave key, web_search asks Brave", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    Response.json({
      web: { results: [{ title: "A", url: "https://a.example/" }] },
    }),
  );
  const { run } = setUp({ braveKey: "key", fetch });
  const { result } = await run("web_search", { query: "refunds" });
  expect(result).toContain("https://a.example/");
  expect(String(fetch.mock.calls[0][0])).toContain(BRAVE_SEARCH_URL);
});

describe("read_url", () => {
  test("forgives a heading or a slash after the path", async () => {
    const { run } = setUp();
    for (const end of ["#Approval limits", "/"]) {
      const { result } = await run("read_url", {
        url: `knowledge://policies/refunds${end}`,
      });
      expect(result).toMatch(/^# Refunds\n/);
    }
  });

  test("fails on a document that doesn't exist, or a path that climbs", async () => {
    const { run } = setUp();
    for (const path of ["policies/nope", "policies/../../package", ""]) {
      const { result, failed } = await run("read_url", {
        url: `knowledge://${path}`,
      });
      expect(failed).toBe(true);
      expect(result).toContain("There is no document at");
    }
  });

  test("refuses a private address without fetching it", async () => {
    const fetch = vi.fn();
    const { result, failed } = await setUp({ fetch }).run("read_url", {
      url: "http://localhost/",
    });
    expect(failed).toBe(true);
    expect(result).toContain("Refused");
    expect(fetch).not.toHaveBeenCalled();
  });
});

test("findings and the report land in the run's own notebook", async () => {
  const { notebook, run } = setUp();
  const other = setUp();
  const first = { fact: "Up to $200 needs no approval.", source: "Refunds" };
  const second = { fact: "Above $1,000, finance approves.", source: "Refunds" };
  await run("save_finding", first);
  await run("save_finding", second);
  await run("write_report", { report: "Finance approves it (Refunds)." });
  expect(notebook.findings).toEqual([first, second]);
  expect(notebook.report).toBe("Finance approves it (Refunds).");
  expect(other.notebook).toEqual(new Notebook());
});

test("a finding needs a fact and a source", async () => {
  const { notebook, run } = setUp();
  for (const input of [
    { fact: "Up to $200 needs no approval.", source: " " },
    { fact: "", source: "Refunds" },
  ]) {
    expect((await run("save_finding", input)).failed).toBe(true);
  }
  expect(notebook.findings).toEqual([]);
});
