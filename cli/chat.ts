// The terminal chat. Run it with `pnpm chat`, which is:
//   node --env-file-if-exists=.env.local --import tsx cli/chat.ts
// Flags: --provider anthropic|openai, --model <id>, --effort low|medium|high,
// --temperature <n>, --max-tokens <n>. Type /help in the chat for commands.
//
// It runs as plain Node, outside Next.js, where src/lib/config.ts can't load,
// so it reads ANTHROPIC_API_KEY, OPENAI_API_KEY, BRAVE_SEARCH_KEY,
// VOYAGE_API_KEY, GITHUB_TOKEN and GITHUB_REPO itself, and DATABASE_URL through
// cli/db.ts. With both GITHUB_ variables set, the chat can find, file and
// comment on tickets.
import { createInterface } from "node:readline/promises";
import { parseArgs, styleText } from "node:util";

import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";

import { asOperator } from "../src/lib/actor";
import type { AgentOptions } from "../src/lib/agent";
import {
  anthropic,
  openai,
  type Effort,
  type Provider,
  type ToolCall,
} from "../src/lib/providers";
import {
  customerSections,
  type KnowledgeOptions,
} from "../src/lib/knowledge-tools";
import { customer } from "../src/lib/customer";
import { voyage } from "../src/lib/embeddings";
import { investigate, type Entry } from "../src/lib/investigate";
import { policySource } from "../src/lib/policy-files";
import { research } from "../src/lib/research";
import { Session, type Cost } from "../src/lib/session";
import { SYSTEM_PROMPT } from "../src/lib/system-prompt";
import { toolsFor, type PageCache } from "../src/lib/tools";
import { query } from "./db";

const EFFORTS: Effort[] = ["low", "medium", "high"];

const HELP = `Commands:
  /model                     list the models
  /model <provider> [model]  switch provider (and model); the chat continues
  /model <model>             switch model on the current provider
  /research <question>       answer from the policies (and the web, with
                             BRAVE_SEARCH_KEY), citing sources
  /investigate <question>    let an analyst look into it in the documents and
                             on the web: it shows each step, then reports
                             with sources and the cost
  /system [text]             show the system prompt, or replace it
  /cost                      tokens and dollars so far
  /help                      this list
  /exit                      quit
A model id that isn't listed still works; /cost names it as unpriced.`;

// The SDK clients are created on first use, so a missing key fails at the
// request, not here.
const providers: Record<Provider["name"], Provider> = {
  anthropic: anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }),
  openai: openai({ apiKey: process.env.OPENAI_API_KEY }),
};

/** For the knowledge tools of the chat and of /investigate. */
const knowledge: KnowledgeOptions = {
  db: query,
  embedder: voyage(process.env.VOYAGE_API_KEY),
};

/** Web pages being fetched again; the exit waits for them. */
const refreshing = new Set<Promise<void>>();

/** For read_url. The caller is the terminal's own, as in its traces. */
const cache: PageCache = {
  caller: "terminal",
  background(task) {
    const done = task().finally(() => refreshing.delete(done));
    refreshing.add(done);
  },
};

function isProviderName(name: string): name is Provider["name"] {
  return Object.hasOwn(providers, name);
}

function parseFlags(): Session {
  const { values } = parseArgs({
    options: {
      provider: { type: "string", default: "anthropic" },
      model: { type: "string" },
      effort: { type: "string" },
      temperature: { type: "string" },
      "max-tokens": { type: "string", default: "1024" },
    },
  });

  if (!isProviderName(values.provider)) {
    throw new Error(
      `--provider must be one of: ${Object.keys(providers).join(", ")}`,
    );
  }
  const effort = values.effort as Effort | undefined;
  if (effort !== undefined && !EFFORTS.includes(effort)) {
    throw new Error(`--effort must be one of: ${EFFORTS.join(", ")}`);
  }
  const temperature =
    values.temperature === undefined ? undefined : Number(values.temperature);
  if (temperature !== undefined && !(temperature >= 0 && temperature <= 2)) {
    throw new Error("--temperature must be a number from 0 to 2");
  }
  const maxTokens = Number(values["max-tokens"]);
  if (!Number.isInteger(maxTokens) || maxTokens < 1) {
    throw new Error("--max-tokens must be a whole number above 0");
  }

  return new Session({
    provider: providers[values.provider],
    model: values.model,
    system: SYSTEM_PROMPT,
    maxTokens,
    temperature,
    effort,
    // The person at the terminal holds the keys, so nothing is held back.
    tools: toolsFor("admin", {
      ...knowledge,
      cache,
      braveKey: process.env.BRAVE_SEARCH_KEY,
      github: {
        token: process.env.GITHUB_TOKEN,
        repo: process.env.GITHUB_REPO,
      },
    }),
    db: query,
  });
}

/** Dim on a terminal only; styleText leaves piped output plain. */
function dim(text: string): string {
  return styleText("dim", text, { stream: process.stdout });
}

/** One dimmed line per tool call: its name and input, and whether it failed. */
function formatCall(call: ToolCall): string {
  const input = shorten(JSON.stringify(call.input) ?? "");
  return dim(`${call.name} ${input}${call.failed ? " (failed)" : ""}`);
}

/** At most 160 characters, on one line. */
function shorten(text: string): string {
  const chars = Array.from(text.replace(/\s+/g, " ").trim());
  return chars.length > 160
    ? `${chars.slice(0, 159).join("")}…`
    : chars.join("");
}

/**
 * Streamed output: text as it comes, and whole dimmed lines (tool calls,
 * research steps, an agent's thoughts) that start on a line of their own.
 */
function output() {
  // Whether the output so far ends mid-line.
  let midLine = false;
  return {
    text(text: string) {
      process.stdout.write(text);
      if (text) midLine = !text.endsWith("\n");
    },
    line(text: string) {
      if (midLine) process.stdout.write("\n");
      process.stdout.write(`${text}\n`);
      midLine = false;
    },
    end() {
      if (midLine) process.stdout.write("\n");
      midLine = false;
    },
  };
}

/**
 * Runs the research chain on the current provider. Its spend goes into
 * /cost as it happens; the question and answer enter the history only when
 * the whole chain succeeds.
 */
async function runResearch(
  session: Session,
  question: string,
  out: ReturnType<typeof output>,
): Promise<void> {
  if (!question) throw new Error("Usage: /research <question>");
  const answer = await research(
    question,
    session.provider,
    {
      step: (message) => out.line(dim(`${message}…`)),
      text: (delta) => out.text(delta),
      spend: (model, usage) => session.record(model, usage),
    },
    { policies: policySource, braveKey: process.env.BRAVE_SEARCH_KEY },
  );
  session.history.push(
    { role: "user", content: question },
    { role: "assistant", content: answer },
  );
}

/** The session's model for the AI SDK, which the agent loop runs on. */
function agentModel(session: Session): AgentOptions["model"] {
  const create: (id: string) => AgentOptions["model"] =
    session.provider.name === "openai"
      ? createOpenAI({ apiKey: process.env.OPENAI_API_KEY })
      : createAnthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return create(session.model);
}

const usd = (dollars: number) => `$${dollars.toFixed(4)}`;

/** An entry of the investigation's log as one dimmed line. */
function formatEntry(entry: Entry): string {
  const clock = entry.at.toLocaleTimeString("en-GB");
  const start = dim(`${clock} `);
  switch (entry.kind) {
    case "thought":
      return start + dim(`· ${shorten(entry.text)}`);
    case "tool":
      return start + dim("⚙ ") + formatCall(entry);
    case "done": {
      const { outcome, steps, dollars } = entry;
      const count = `${steps} ${steps === 1 ? "step" : "steps"}`;
      return start + dim(`✓ ${outcome}, ${count}, ${usd(dollars)}`);
    }
  }
}

/**
 * Investigates on the current model. Each model call goes into /cost as it
 * returns, so a run that fails halfway still counts. The question and report
 * enter the history, also when a limit ended the run: the report then says so
 * and lists the findings.
 */
async function runInvestigation(
  session: Session,
  question: string,
  out: ReturnType<typeof output>,
): Promise<void> {
  if (!question) throw new Error("Usage: /investigate <question>");
  const { report, total } = await investigate(question, agentModel(session), {
    knowledge: { ...knowledge, sections: customerSections },
    cache,
    braveKey: process.env.BRAVE_SEARCH_KEY,
    on: {
      log: (entry) => out.line(formatEntry(entry)),
      spend: (model, usage) => session.record(model, usage),
    },
  });
  out.text(report);
  out.line(`\n${dim(`Cost: ${usd(total)}`)}`);
  session.history.push(
    { role: "user", content: question },
    { role: "assistant", content: report },
  );
}

function listModels(session: Session): string {
  return Object.values(providers)
    .map((provider) => {
      const rows = provider.models.map((m) => {
        const current = provider === session.provider && m.id === session.model;
        return `  ${current ? "*" : " "} ${m.id}  $${m.inputPrice} in, $${m.outputPrice} out per million tokens`;
      });
      const unlisted =
        provider === session.provider &&
        !provider.models.some((m) => m.id === session.model);
      if (unlisted) rows.push(`  * ${session.model}  unpriced`);
      return `${provider.name}\n${rows.join("\n")}`;
    })
    .join("\n");
}

function formatCost(cost: Cost): string {
  const lines = [
    `Tokens: ${cost.inputTokens.toLocaleString("en-US")} in, ${cost.outputTokens.toLocaleString("en-US")} out`,
    `Cost: $${cost.dollars.toFixed(6)}`,
  ];
  if (cost.unpriced.length > 0) {
    lines.push(`Unpriced, not in the cost: ${cost.unpriced.join(", ")}`);
  }
  return lines.join("\n");
}

/** Handles a /command. Returns false when the chat should end. */
function command(session: Session, line: string): boolean {
  const [name, ...args] = line.split(/\s+/);
  switch (name) {
    case "/exit":
      return false;
    case "/help":
      console.log(HELP);
      break;
    case "/cost":
      console.log(formatCost(session.cost()));
      break;
    case "/system": {
      const text = line.slice(name.length).trim();
      if (text) {
        session.system = text;
        console.log("System prompt replaced.");
      } else {
        console.log(session.system);
      }
      break;
    }
    case "/model": {
      if (args.length === 0) {
        console.log(listModels(session));
        break;
      }
      if (args.length > 2) throw new Error("Usage: /model [provider] [model]");
      const [first, second] = args;
      if (isProviderName(first)) session.use(providers[first], second);
      else if (second === undefined) session.use(session.provider, first);
      else throw new Error(`Unknown provider "${first}"`);
      console.log(`Now on ${session.provider.name}/${session.model}.`);
      break;
    }
    default:
      throw new Error(`Unknown command ${name}. Type /help.`);
  }
  return true;
}

async function main() {
  let session: Session;
  try {
    session = parseFlags();
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
    return;
  }

  // The prompt is written only on a terminal, so piped runs print the
  // replies and nothing else.
  const tty = process.stdin.isTTY === true;
  const rl = createInterface({
    input: process.stdin,
    output: tty ? process.stdout : undefined,
  });
  rl.setPrompt("> ");
  // Piped input can end while a reply streams; readline then closes and
  // refuses to prompt, though the lines it already read still arrive.
  let open = true;
  rl.on("close", () => (open = false));
  const prompt = () => {
    if (tty && open) rl.prompt();
  };
  if (tty) {
    console.log(
      `${customer.assistant} chat on ${session.provider.name}/${session.model}. Type /help for commands.`,
    );
  }

  prompt();
  // Lines wait in the iterator while a reply streams, so they're handled in
  // order, piped input included.
  for await (const raw of rl) {
    const line = raw.trim();
    const out = output();
    try {
      if (/^\/research(\s|$)/.test(line)) {
        await runResearch(session, line.slice("/research".length).trim(), out);
        out.end();
      } else if (/^\/investigate(\s|$)/.test(line)) {
        const question = line.slice("/investigate".length).trim();
        await runInvestigation(session, question, out);
        out.end();
      } else if (line.startsWith("/")) {
        if (!command(session, line)) break;
      } else if (line) {
        await session.send(line, {
          text: out.text,
          tool: (call) => out.line(formatCall(call)),
        });
        process.stdout.write("\n");
      }
    } catch (error) {
      // The failed turn left no history; the chat goes on.
      out.end();
      console.error(`Error: ${(error as Error).message}`);
    }
    prompt();
  }
  rl.close();
  await session.traced();
  await Promise.all(refreshing);
  // Every turn now opens the connection, and an open one delays the exit.
  await query.close();
}

void asOperator(main);
