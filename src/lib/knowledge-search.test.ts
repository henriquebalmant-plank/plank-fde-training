import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";

import { DIMENSIONS, type Embedder } from "./embeddings";
import type * as Knowledge from "./knowledge";
import { SCHEMA } from "./schema";
import type { Query } from "./tools";

// The index and search over a small knowledge base in a temporary folder, so
// tests can edit it, and an in-memory database running the real schema.

let root: string;
let db: Query;
let knowledge: typeof Knowledge;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "knowledge-"));
  // The customer's file is not in that folder, so it loads first.
  await import("./customer");
  // knowledge.ts takes its folder from the working directory when it loads.
  vi.spyOn(process, "cwd").mockReturnValue(root);
  knowledge = await import("./knowledge");
  vi.mocked(process.cwd).mockRestore();

  const pg = new PGlite("memory://", { extensions: { vector } });
  for (const statement of SCHEMA) await pg.query(statement);
  db = async <T extends Record<string, unknown>>(
    text: string,
    params: unknown[] = [],
  ) => (await pg.query<T>(text, params)).rows;
});

afterAll(() => rm(root, { recursive: true, force: true }));

async function write(document: string, title: string, body: string) {
  const file = path.join(root, "content", "knowledge", `${document}.md`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(
    file,
    `---\ntitle: ${title}\nowner: operations\nupdated: 2026-12-01\nsummary: A test.\n---\n\n${body}\n`,
  );
}

beforeEach(async () => {
  await rm(path.join(root, "content"), { recursive: true, force: true });
  await write(
    "policies/refunds",
    "Refunds",
    "## Approval limits\n\nA lead approves a refund above $200.\n\n## Recording a refund\n\nLink the payment in the ticket.",
  );
  await write(
    "faq/returns",
    "Returns",
    "How returns work.\n\n## Sending an item back\n\nReturn an item within 30 days for a refund.",
  );
  await write(
    "it/vpn",
    "VPN",
    "## Error E-4012\n\nThe certificate expired. Sign in again.",
  );
  await db("delete from chunks");
});

/**
 * A fake embedder with one direction per topic, so "money back" sits near
 * "refund" though they share no word. It records what it embeds.
 */
function fakeEmbedder() {
  const calls: { texts: string[]; kind: string }[] = [];
  const topics = [/refund|money/i, /vpn|certificate/i, /return|item/i];
  const embedder: Embedder = {
    model: "fake",
    async embed(texts, kind) {
      calls.push({ texts, kind });
      return texts.map((text) => [
        ...topics.map((topic) => (topic.test(text) ? 1 : 0)),
        0.1,
        ...Array(DIMENSIONS - topics.length - 1).fill(0),
      ]);
    },
  };
  return { embedder, calls };
}

const names = (chunks: { path: string; heading: string }[]) =>
  chunks.map((chunk) => `${chunk.path}#${chunk.heading}`);

const stored = async () =>
  names(
    await db<{ path: string; heading: string }>(
      "select path, heading from chunks order by path, position",
    ),
  );

describe("chunksOf", () => {
  const chunks = (body: string) =>
    knowledge
      .chunksOf({
        path: "it/vpn",
        section: "it",
        slug: "vpn",
        title: "VPN",
        owner: "operations",
        updated: "2026-12-01",
        body,
      })
      .map(({ heading, text }) => [heading, text]);

  test("makes one chunk per ## heading, with its ### parts", () => {
    expect(
      chunks("## One\n\nFirst.\n\n### Part\n\nMore.\n\n## Two\nSecond."),
    ).toEqual([
      ["One", "First.\n\n### Part\n\nMore."],
      ["Two", "Second."],
    ]);
  });

  test("puts text before the first ## under the title", () => {
    expect(chunks("Intro.\n\n## One\n\nFirst.")).toEqual([
      ["VPN", "Intro."],
      ["One", "First."],
    ]);
  });

  test("ignores a ## inside a code block", () => {
    expect(chunks("## One\n\n```sh\n## a comment\n```\n\nEnd.")).toEqual([
      ["One", "```sh\n## a comment\n```\n\nEnd."],
    ]);
  });

  test("joins a repeated heading, so path#heading stays unique", () => {
    expect(chunks("## One\n\nA.\n\n## Two\n\nB.\n\n## One\n\nC.")).toEqual([
      ["One", "A.\n\n\nC."],
      ["Two", "B."],
    ]);
  });
});

describe("indexKnowledge", () => {
  test("stores every section and counts them", async () => {
    await expect(knowledge.indexKnowledge(db)).resolves.toEqual({
      documents: 3,
      chunks: 5,
    });
    await expect(stored()).resolves.toEqual([
      "faq/returns#Returns",
      "faq/returns#Sending an item back",
      "it/vpn#Error E-4012",
      "policies/refunds#Approval limits",
      "policies/refunds#Recording a refund",
    ]);
  });

  test("a rebuild replaces an edited document's chunks and keeps the rest", async () => {
    await knowledge.indexKnowledge(db);
    const others =
      "select * from chunks where path <> 'policies/refunds' order by id";
    const before = await db(others);

    await write(
      "policies/refunds",
      "Refunds",
      "## Approval limits\n\nA lead approves a refund above $300.\n\n## Deadlines\n\nWithin 5 days.",
    );
    await knowledge.indexKnowledge(db);

    await expect(
      db(
        "select heading, text from chunks where path = 'policies/refunds' order by position",
      ),
    ).resolves.toEqual([
      {
        heading: "Approval limits",
        text: "A lead approves a refund above $300.",
      },
      { heading: "Deadlines", text: "Within 5 days." },
    ]);
    await expect(db(others)).resolves.toEqual(before);
  });

  test("a rebuild removes a deleted document", async () => {
    await knowledge.indexKnowledge(db);
    await rm(path.join(root, "content", "knowledge", "it", "vpn.md"));
    await knowledge.indexKnowledge(db);
    expect((await stored()).join()).not.toContain("it/vpn");
  });

  test("a rebuild without an embedder clears only changed text's embeddings", async () => {
    const { embedder, calls } = fakeEmbedder();
    await knowledge.indexKnowledge(db, embedder);
    expect(calls[0].kind).toBe("document");
    expect(calls[0].texts[0]).toBe("Returns\nReturns\n\nHow returns work.");

    await write("it/vpn", "VPN", "## Error E-4012\n\nNew text.");
    await knowledge.indexKnowledge(db);

    const bare = await db<{ path: string; heading: string }>(
      "select path, heading from chunks where embedding is null",
    );
    expect(names(bare)).toEqual(["it/vpn#Error E-4012"]);
  });
});

describe("find by words", () => {
  test("builds an empty index, then ranks by how many words match", async () => {
    const { mode, matches } = await knowledge.find(
      db,
      "Who approves a refund above $200?",
    );

    expect(mode).toBe("words");
    expect(matches[0]).toEqual({
      path: "policies/refunds",
      title: "Refunds",
      heading: "Approval limits",
      text: "A lead approves a refund above $200.",
      score: expect.any(Number),
    });
    // approv, refund and 200 match there; only refund does in the others.
    expect(Math.floor(matches[0].score)).toBe(3);
    expect(names(matches.slice(1)).sort()).toEqual([
      "faq/returns#Sending an item back",
      "policies/refunds#Recording a refund",
    ]);
    const scores = matches.map((match) => match.score);
    expect(scores).toEqual(scores.toSorted((a, b) => b - a));
  });

  test("two first searches at once both succeed", async () => {
    const [a, b] = await Promise.all([
      knowledge.find(db, "refund"),
      knowledge.find(db, "certificate"),
    ]);
    expect(a.matches).toHaveLength(3);
    expect(names(b.matches)).toEqual(["it/vpn#Error E-4012"]);
    await expect(stored()).resolves.toHaveLength(5);
  });

  test("searches only the allowed sections, before the limit", async () => {
    const { matches } = await knowledge.find(db, "refund approval limit", {
      sections: ["faq"],
      limit: 1,
    });
    expect(names(matches)).toEqual(["faq/returns#Sending an item back"]);
    await expect(
      knowledge.find(db, "refund", { sections: [] }),
    ).resolves.toEqual({ mode: "words", matches: [] });
  });

  test.each(["", "   ", "what is the", "?!", "& | ! :* ( '", "\0"])(
    "finds nothing, without an error, for %j",
    async (question) => {
      await expect(knowledge.find(db, question)).resolves.toEqual({
        mode: "words",
        matches: [],
      });
    },
  );

  test.each(["refund's & !vpn", "refund:* | '", "\\refund\\", "x\\'y refund"])(
    "reads tsquery syntax in %j as plain text",
    async (question) => {
      const { matches } = await knowledge.find(db, question);
      expect(names(matches)).toContain("policies/refunds#Recording a refund");
    },
  );
});

describe("find by meaning", () => {
  test("ranks by embeddings when the index has them", async () => {
    const { embedder, calls } = fakeEmbedder();
    const { mode, matches } = await knowledge.find(db, "money back", {
      embedder,
      limit: 2,
    });

    expect(mode).toBe("meaning");
    expect(calls.map((call) => call.kind)).toEqual(["document", "query"]);
    expect(names(matches)).toEqual([
      "policies/refunds#Approval limits",
      "policies/refunds#Recording a refund",
    ]);
    expect(matches[0].score).toBeCloseTo(1);
  });

  test("searches only the allowed sections, before the limit", async () => {
    const { embedder } = fakeEmbedder();
    const { mode, matches } = await knowledge.find(db, "money back", {
      embedder,
      sections: ["it"],
      limit: 1,
    });
    expect(mode).toBe("meaning");
    expect(names(matches)).toEqual(["it/vpn#Error E-4012"]);
  });

  test("falls back to words over an index built without embeddings", async () => {
    await knowledge.indexKnowledge(db);
    const { embedder, calls } = fakeEmbedder();

    const { mode, matches } = await knowledge.find(db, "certificate", {
      embedder,
    });

    expect(mode).toBe("words");
    expect(names(matches)).toEqual(["it/vpn#Error E-4012"]);
    expect(calls).toEqual([]);
  });

  test("falls back to words when only some chunks have embeddings", async () => {
    const { embedder } = fakeEmbedder();
    await knowledge.indexKnowledge(db, embedder);
    await write("it/vpn", "VPN", "## Error E-4012\n\nA new certificate.");
    await knowledge.indexKnowledge(db);

    const { mode } = await knowledge.find(db, "certificate", { embedder });
    expect(mode).toBe("words");
  });
});

describe("find when the embedder fails", () => {
  const down: Embedder = {
    model: "fake",
    embed: () => Promise.reject(new Error("Voyage AI could not be reached.")),
  };
  const warn = vi.spyOn(console, "warn");

  beforeEach(() => {
    warn.mockReset().mockImplementation(() => {});
  });
  afterAll(() => warn.mockRestore());

  /** One warning, with the error's message and without the question. */
  const expectOneWarning = () =>
    expect(warn.mock.calls).toEqual([
      ["Searching by words: Voyage AI could not be reached."],
    ]);

  test("falls back to words when the question can't be embedded", async () => {
    await knowledge.indexKnowledge(db, fakeEmbedder().embedder);

    const { mode, matches } = await knowledge.find(db, "certificate", {
      embedder: down,
    });

    expect(mode).toBe("words");
    expect(names(matches)).toEqual(["it/vpn#Error E-4012"]);
    expectOneWarning();
  });

  test("builds the index without embeddings when the embedder is down", async () => {
    const { mode, matches } = await knowledge.find(db, "certificate", {
      embedder: down,
    });

    expect(mode).toBe("words");
    expect(names(matches)).toEqual(["it/vpn#Error E-4012"]);
    await expect(stored()).resolves.toHaveLength(5);
    // The index keeps no embeddings, so the warning says how to get them.
    expect(warn.mock.calls).toEqual([
      [
        "Searching by words until `pnpm knowledge:index` runs: Voyage AI could not be reached.",
      ],
    ]);
  });

  test("falls back to words when the question's embedding takes too long", async () => {
    await knowledge.indexKnowledge(db, fakeEmbedder().embedder);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const asked = Promise.withResolvers<void>();
      const hanging: Embedder = {
        model: "fake",
        embed: () => {
          asked.resolve();
          return new Promise<never>(() => {});
        },
      };
      const found = knowledge.find(db, "certificate", { embedder: hanging });

      await asked.promise;
      await vi.advanceTimersByTimeAsync(5_000);

      await expect(found).resolves.toMatchObject({ mode: "words" });
      expect(warn.mock.calls).toEqual([
        ["Searching by words: No embedding within 5 seconds."],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  test("still reports a database failure", async () => {
    // Only the write fails, after the embedder has, so the fallback runs.
    const broken = ((text, params) =>
      text.includes("insert into chunks")
        ? Promise.reject(new Error("No database."))
        : db(text, params)) as Query;

    await expect(
      knowledge.find(broken, "certificate", { embedder: down }),
    ).rejects.toThrow("No database.");
  });

  test("still fails indexKnowledge", async () => {
    await expect(knowledge.indexKnowledge(db, down)).rejects.toThrow(
      "Voyage AI could not be reached.",
    );
  });
});

describe("grep", () => {
  test("returns matching lines with their heading, ignoring case", async () => {
    await expect(knowledge.grep("e-\\d{4}|LEAD")).resolves.toEqual([
      { path: "it/vpn", heading: "Error E-4012", line: "## Error E-4012" },
      {
        path: "policies/refunds",
        heading: "Approval limits",
        line: "A lead approves a refund above $200.",
      },
    ]);
  });

  test("searches one document, or only the allowed sections", async () => {
    const paths = async (options: Parameters<typeof knowledge.grep>[1]) => [
      ...new Set((await knowledge.grep("refund", options)).map((l) => l.path)),
    ];
    await expect(paths({ path: "faq/returns" })).resolves.toEqual([
      "faq/returns",
    ]);
    await expect(paths({ sections: ["policies"] })).resolves.toEqual([
      "policies/refunds",
    ]);
    await expect(
      paths({ path: "faq/returns", sections: ["policies"] }),
    ).resolves.toEqual([]);
  });

  test("stops a pattern that would run for years", async () => {
    await write("it/slow", "Slow", `## Slow\n\n${"a".repeat(60)}!`);
    const started = Date.now();
    await expect(knowledge.grep("(a+)+$")).rejects.toThrow(
      "The pattern takes too long. Use a simpler one.",
    );
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  test("refuses an invalid, empty or oversized pattern", async () => {
    await expect(knowledge.grep("(")).rejects.toThrow(
      /Invalid regular expression/,
    );
    await expect(knowledge.grep("")).rejects.toThrow("1 to 200 characters");
    await expect(knowledge.grep("a".repeat(201))).rejects.toThrow(
      "1 to 200 characters",
    );
  });
});
