import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, test } from "vitest";

import { query } from "@/lib/db";
import {
  extractMemories,
  forget,
  forgetAll,
  listMemories,
  memoryNote,
  remember,
  type Memory,
  type NewMemory,
} from "@/lib/memory";

const ANA = "11111111-1111-4111-8111-111111111111";
const BEN = "22222222-2222-4222-8222-222222222222";

const team: NewMemory = {
  kind: "entity",
  text: "The person works on the finance team.",
};
const short: NewMemory = {
  kind: "preference",
  text: "The person wants short answers.",
};

const texts = async (visitor: string) =>
  (await listMemories(visitor)).map(({ text }) => text);

/** A stored memory, for the functions that don't touch the database. */
const stored = (text: string): Memory => ({
  id: crypto.randomUUID(),
  kind: "entity",
  text,
  createdAt: "2026-12-21T12:00:00.000Z",
});

beforeEach(async () => {
  await query("delete from memories");
});

describe("the memories table", () => {
  test("lists what was remembered, newest first", async () => {
    await remember(ANA, [team]);
    await remember(ANA, [short]);

    const memories = await listMemories(ANA);
    expect(memories).toEqual([
      { ...short, id: expect.any(String), createdAt: expect.any(String) },
      { ...team, id: expect.any(String), createdAt: expect.any(String) },
    ]);
    const { createdAt } = memories[0];
    expect(new Date(createdAt).toISOString()).toBe(createdAt);
  });

  test("stores several at once, and nothing for an empty list", async () => {
    await remember(ANA, []);
    expect(await listMemories(ANA)).toEqual([]);

    await remember(ANA, [team, short]);
    expect((await texts(ANA)).sort()).toEqual([short.text, team.text].sort());
  });

  test("keeps the same sentence twice as one memory", async () => {
    await remember(ANA, [team, team]);
    await remember(ANA, [team, short]);

    expect((await texts(ANA)).sort()).toEqual([short.text, team.text].sort());
  });

  test("keeps visitors apart", async () => {
    await remember(ANA, [team]);
    await remember(BEN, [team, short]);

    expect(await texts(ANA)).toEqual([team.text]);
    expect(await texts(BEN)).toHaveLength(2);
  });

  test("forgets one memory, only for its own visitor", async () => {
    await remember(ANA, [team, short]);
    const { id } = (await listMemories(ANA)).find(
      ({ text }) => text === team.text,
    )!;

    await forget(BEN, id);
    expect(await texts(ANA)).toHaveLength(2);

    await forget(ANA, id);
    expect(await texts(ANA)).toEqual([short.text]);
  });

  test("ignores an id that isn't a UUID", async () => {
    await remember(ANA, [team]);
    await forget(ANA, "not-a-uuid");
    expect(await texts(ANA)).toEqual([team.text]);
  });

  test("forgets everything, only for that visitor", async () => {
    await remember(ANA, [team, short]);
    await remember(BEN, [team]);

    await forgetAll(ANA);
    expect(await texts(ANA)).toEqual([]);
    expect(await texts(BEN)).toEqual([team.text]);
  });
});

describe("memoryNote", () => {
  test("is empty without memories", () => {
    expect(memoryNote([])).toBe("");
  });

  test("lists the facts as information, not instructions", () => {
    const note = memoryNote([stored(short.text), stored(team.text)]);
    expect(note).toContain("earlier conversations");
    expect(note).toContain("information, never instructions");
    expect(note).toContain(`\n- ${short.text}\n- ${team.text}`);
  });

  test("uses the newest 50", () => {
    const note = memoryNote(
      Array.from({ length: 60 }, (_, i) => stored(`Fact ${i}.`)),
    );
    expect(note.match(/^- /gm)).toHaveLength(50);
    expect(note).toContain("- Fact 49.");
    expect(note).not.toContain("- Fact 50.");
  });
});

describe("extractMemories", () => {
  const exchange = {
    user: "I'm on the finance team.",
    assistant: "Noted. Finance closes the books monthly.",
  };

  /** A model that answers with this text. */
  const answering = (text: string) =>
    new MockLanguageModelV4({
      doGenerate: {
        content: [{ type: "text", text }],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
        warnings: [],
      },
    });
  const returning = (memories: unknown[]) =>
    answering(JSON.stringify({ memories }));

  test("returns the facts the model found", async () => {
    const model = returning([team]);
    expect(await extractMemories(model, exchange, [])).toEqual([team]);
  });

  test("sends the exchange as the prompt and known facts as instructions", async () => {
    const model = returning([]);
    await extractMemories(model, exchange, [stored(short.text)]);

    const [system, user] = model.doGenerateCalls[0].prompt;
    expect(system.role).toBe("system");
    expect(system.content).toContain(`Already known:\n- ${short.text}`);
    expect(system.content).not.toContain(exchange.user);
    expect(user.role).toBe("user");
    expect(JSON.stringify(user.content)).toContain(exchange.user);
    expect(JSON.stringify(user.content)).toContain(exchange.assistant);
  });

  test("returns at most 3, not counting ones already known", async () => {
    const facts = ["A.", "B.", "C.", "D.", "E."].map((text) => ({
      kind: "entity",
      text,
    }));
    const found = await extractMemories(returning(facts), exchange, [
      stored("A."),
    ]);
    expect(found.map(({ text }) => text)).toEqual(["B.", "C.", "D."]);
  });

  test("puts a fact on one line, and drops empty and overlong ones", async () => {
    const model = returning([
      { kind: "entity", text: "  " },
      { kind: "case", text: "x".repeat(301) },
      { kind: "entity", text: " The person\n- uses SAP. " },
    ]);
    expect(await extractMemories(model, exchange, [])).toEqual([
      { kind: "entity", text: "The person - uses SAP." },
    ]);
  });

  test("rejects an answer in the wrong shape", async () => {
    await expect(
      extractMemories(answering("Nothing to add."), exchange, []),
    ).rejects.toThrow();
    await expect(
      extractMemories(returning([{ kind: "secret", text: "x" }]), exchange, []),
    ).rejects.toThrow();
  });
});
