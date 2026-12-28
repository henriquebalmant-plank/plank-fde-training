// Tracing: one row in `traces` for every model call, with who it was for, its
// tokens, dollars and time. A trace never holds content: no prompt, reply or
// provider's error message. This file imports neither `server-only` nor
// `@/lib/config` and uses relative imports, because the terminal scripts (cli/)
// load it as plain Node.
import { AsyncLocalStorage } from "node:async_hooks";

import { wrapLanguageModel, type LanguageModel } from "ai";

import { SimulatedOutage } from "./fallback";
import { costOf } from "./providers";
import type { Query } from "./tools";

export type TraceContext = {
  /** Who the call is for: a visitor's id, or a name such as "workflow". */
  tenant: string;
  /** What the call does, such as "chat". */
  name: string;
  /** The prompt and its version, such as "workbot/system@2". */
  prompt?: string;
  /** The model that failed, when this call took over from it. */
  fallbackFrom?: string;
  /** Why it failed: errorLabel()'s text, never a message. */
  fallbackReason?: string;
};

export type Trace = TraceContext & {
  model: string;
  /** Every input token, cached ones included. */
  input: number;
  output: number;
  /** Input tokens read from the prompt cache. */
  cached: number;
  /** 0 for a model without a listed price. */
  dollars: number;
  /** Null when nobody timed the call. */
  ms: number | null;
  ok: boolean;
  /** The error's name and HTTP status; a rehearsed outage's message. */
  error: string | null;
};

const contexts = new AsyncLocalStorage<Partial<TraceContext>>();

/**
 * Runs fn with this context for every traced call inside it, `after()` work
 * and nested promises included. It merges over the outer context; an explicit
 * undefined clears a field.
 */
export function withTrace<T>(context: Partial<TraceContext>, fn: () => T): T {
  return contexts.run({ ...contexts.getStore(), ...context }, fn);
}

type ConcreteModel = Exclude<LanguageModel, string>;
type Middleware = Extract<
  Parameters<typeof wrapLanguageModel>[0]["middleware"],
  { wrapGenerate?: unknown }
>;
type WrapStream = NonNullable<Middleware["wrapStream"]>;
type StreamResult = Awaited<ReturnType<WrapStream>>;
type Part = StreamResult["stream"] extends ReadableStream<infer P> ? P : never;
type ModelUsage = Extract<Part, { type: "finish" }>["usage"];

/**
 * The model, recording each of its calls in db. A retry is a call of its own.
 * The context is read when a call starts. Later steps of a streamed reply can
 * start outside the request's async context, so a call that finds none uses
 * the one present when traced() ran.
 */
export function traced(model: ConcreteModel, db: Query): ConcreteModel {
  const created = contexts.getStore();

  /** Starts the clock; the returned function records the call, once. */
  function start(signal: AbortSignal | undefined) {
    // A fallback sets its 2 fields even where there is no other context, so
    // only a context with a name is a whole one.
    const current = contexts.getStore();
    const context = current?.name ? current : { ...created, ...current };
    const began = performance.now();
    let recorded = false;
    return async (
      usage: ModelUsage | undefined,
      failure?: { error: unknown },
    ) => {
      if (recorded) return;
      recorded = true;
      const failed = failure !== undefined && !stopped(signal);
      const tokens = {
        inputTokens: usage?.inputTokens.total ?? 0,
        outputTokens: usage?.outputTokens.total ?? 0,
        cachedTokens: usage?.inputTokens.cacheRead ?? 0,
        cacheWriteTokens: usage?.inputTokens.cacheWrite ?? 0,
      };
      await recordTrace(db, {
        tenant: context.tenant ?? "unknown",
        name: context.name ?? "unknown",
        prompt: context.prompt,
        fallbackFrom: context.fallbackFrom,
        fallbackReason: context.fallbackReason,
        model: model.modelId,
        input: tokens.inputTokens,
        output: tokens.outputTokens,
        cached: tokens.cachedTokens,
        dollars: costOf(model.modelId, tokens),
        ms: performance.now() - began,
        ok: !failed,
        error: failed ? errorLabel(failure.error) : null,
      });
    };
  }

  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: "v4",
      async wrapGenerate({ doGenerate, params }) {
        const end = start(params.abortSignal);
        try {
          const result = await doGenerate();
          await end(result.usage);
          return result;
        } catch (error) {
          await end(undefined, { error });
          throw error;
        }
      },
      async wrapStream({ doStream, params }) {
        const end = start(params.abortSignal);
        try {
          const result = await doStream();
          return { ...result, stream: watch(result.stream, end) };
        } catch (error) {
          await end(undefined, { error });
          throw error;
        }
      },
    },
  });
}

/**
 * Passes the stream on and calls end when it closes, breaks or is cancelled.
 * Not a TransformStream: its flush doesn't run for the last two.
 */
function watch(
  stream: ReadableStream<Part>,
  end: (usage?: ModelUsage, failure?: { error: unknown }) => Promise<void>,
): ReadableStream<Part> {
  const reader = stream.getReader();
  let usage: ModelUsage | undefined;
  let failure: { error: unknown } | undefined;
  return new ReadableStream<Part>(
    {
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (done) {
            await end(usage, failure);
            controller.close();
            return;
          }
          if (value.type === "finish") {
            usage = value.usage;
            // A reply that broke off can end this way, with no error part.
            const reason: string = value.finishReason.unified;
            if (reason === "error" || reason === "interrupted") {
              failure ??= { error: { name: reason } };
            }
          } else if (value.type === "error") {
            failure ??= { error: value.error };
          }
          controller.enqueue(value);
        } catch (error) {
          await end(usage, { error });
          throw error;
        }
      },
      async cancel(reason) {
        // Recorded first: cancelling makes a waiting read end as done.
        await end(usage, failure);
        await reader.cancel(reason);
      },
    },
    // Reads a part only when asked for one, as the model's own stream does.
    { highWaterMark: 0 },
  );
}

/** Whether the caller gave up on the call, which is no failure. */
function stopped(signal: AbortSignal | undefined): boolean {
  if (!signal?.aborted) return false;
  const reason: unknown = signal.reason;
  return !(reason instanceof Error && reason.name === "TimeoutError");
}

/**
 * The error's name and HTTP status: a message can quote the prompt. Only a
 * rehearsed outage keeps its message, which is ours and names the model.
 */
export function errorLabel(error: unknown): string {
  if (error instanceof SimulatedOutage) return error.message;
  const { name, statusCode, status } = (error ?? {}) as Record<string, unknown>;
  const label = typeof name === "string" && name ? name : "Error";
  const code = statusCode ?? status;
  return typeof code === "number" ? `${label} ${code}` : label;
}

/** Stores one trace. Never throws: a lost trace must not break the call. */
export async function recordTrace(db: Query, trace: Trace): Promise<void> {
  try {
    await db(
      `insert into traces
         (tenant, name, prompt, model, input, output, cached, dollars, ms, ok,
          error, fallback_from, fallback_reason)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        trace.tenant,
        trace.name,
        trace.prompt ?? null,
        trace.model,
        trace.input,
        trace.output,
        trace.cached,
        trace.dollars,
        trace.ms === null ? null : Math.round(trace.ms),
        trace.ok,
        trace.error,
        trace.fallbackFrom ?? null,
        trace.fallbackReason ?? null,
      ],
    );
  } catch (error) {
    // One line: in the terminal it lands in the middle of the chat. A refused
    // connection has no message, only a code.
    const { message, code } = (error ?? {}) as Record<string, unknown>;
    console.error("A trace could not be recorded:", message || code || error);
  }
}

export type TraceSummary = {
  calls: number;
  errors: number;
  dollars: number;
  /** Input tokens read from the prompt cache. */
  cached: number;
  /** Milliseconds, over the calls that were timed; null when none was. */
  p50: number | null;
  p95: number | null;
  /** The most spend first. */
  tenants: { tenant: string; calls: number; dollars: number }[];
  /** The most calls first. Calls without a prompt aren't here. */
  prompts: {
    prompt: string;
    calls: number;
    dollars: number;
    p50: number | null;
    p95: number | null;
  }[];
  /** The newest first, 50 at most. */
  latest: (Trace & { id: string; at: Date })[];
};

// Casts, because postgres.js returns bigint and numeric as text.
// percentile_cont skips nulls, so an untimed call doesn't count.
const TOTALS = `count(*)::int as calls,
  coalesce(sum(dollars), 0)::float8 as dollars`;
const TIMES = `percentile_cont(0.5) within group (order by ms) as p50,
  percentile_cont(0.95) within group (order by ms) as p95`;
const RECENT = "at > now() - $1::float8 * interval '1 hour'";

/** What the calls of the last `hours` hours add up to. */
export async function traceSummary(
  db: Query,
  hours: number,
): Promise<TraceSummary> {
  const [[totals], tenants, prompts, latest] = await Promise.all([
    db<Omit<TraceSummary, "tenants" | "prompts" | "latest">>(
      `select ${TOTALS}, ${TIMES},
         (count(*) filter (where not ok))::int as errors,
         coalesce(sum(cached), 0)::float8 as cached
       from traces where ${RECENT}`,
      [hours],
    ),
    db<TraceSummary["tenants"][number]>(
      `select tenant, ${TOTALS}
       from traces where ${RECENT}
       group by tenant
       order by dollars desc, calls desc, tenant`,
      [hours],
    ),
    db<TraceSummary["prompts"][number]>(
      `select prompt, ${TOTALS}, ${TIMES}
       from traces where ${RECENT} and prompt is not null
       group by prompt
       order by calls desc, prompt`,
      [hours],
    ),
    db<TraceSummary["latest"][number]>(
      `select id::text as id, at, tenant, name, prompt, model, input, output,
         cached, dollars, ms, ok, error
       from traces where ${RECENT}
       order by at desc, traces.id desc
       limit 50`,
      [hours],
    ),
  ]);
  return {
    ...totals,
    tenants,
    prompts,
    latest: latest.map((row) => ({ ...row, prompt: row.prompt ?? undefined })),
  };
}

export type Failover = {
  /** The trace's name, such as "chat". */
  name: string;
  /** The model that failed. */
  from: string;
  /** The model that got the call next. */
  to: string;
  /** The failure's label, such as "AI_APICallError 529". */
  reason: string;
  calls: number;
};

/** The calls of the last `hours` hours that moved to another model. */
export async function failovers(db: Query, hours: number): Promise<Failover[]> {
  return db<Failover>(
    `select name, fallback_from as "from", model as "to",
       coalesce(fallback_reason, 'Unknown error') as reason,
       count(*)::int as calls
     from traces where ${RECENT} and fallback_from is not null
     group by 1, 2, 3, 4
     order by calls desc, 1, 2, 3, 4`,
    [hours],
  );
}

/**
 * What the calls with exactly this tenant, name and prompt cost since a
 * moment, and their p95 in milliseconds: null when none was timed. Without a
 * prompt, it reads the calls that name none.
 */
export async function spend(
  db: Query,
  context: TraceContext,
  since: Date,
): Promise<{ calls: number; dollars: number; p95: number | null }> {
  const [row] = await db<{
    calls: number;
    dollars: number;
    p95: number | null;
  }>(
    `select ${TOTALS},
       percentile_cont(0.95) within group (order by ms) as p95
     from traces
     where tenant = $1 and name = $2 and prompt is not distinct from $3
       and at >= $4`,
    [context.tenant, context.name, context.prompt ?? null, since],
  );
  return row;
}
