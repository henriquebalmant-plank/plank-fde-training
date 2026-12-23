import type { TraceSummary } from "@/lib/tracing";
import { isVisitorId } from "@/lib/visitor";

/**
 * What /admin/traces shows, as text. The page renders only this, never the
 * summary: a whole visitor id would unlock that visitor's memories, and even a
 * React key ends up in the page's HTML.
 */
export type TracesView = {
  totals: { label: string; value: string }[];
  tenants: { tenant: string; calls: string; spend: string }[];
  prompts: {
    prompt: string;
    calls: string;
    spend: string;
    p50: string;
    p95: string;
  }[];
  latest: {
    id: string;
    name: string;
    model: string;
    /** ISO, for <time>. */
    at: string;
    time: string;
    /** "AI_APICallError 529", or null for a call that worked. */
    failure: string | null;
    tenant: string;
    input: string;
    cached: string;
    output: string;
    spend: string;
    latency: string;
  }[];
};

const count = new Intl.NumberFormat("en-US");

// UTC so the time doesn't depend on the server's time zone.
const clock = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});

/** The first 8 characters of a visitor id; any other tenant whole. */
export function shortTenant(tenant: string): string {
  return isVisitorId(tenant) ? tenant.slice(0, 8) : tenant;
}

/**
 * Dollars with this many decimals, or 2 from a dollar up. A spend too small
 * for them reads "<$0.0001", so that it isn't taken for a free call.
 */
export function formatSpend(dollars: number, decimals: 4 | 5): string {
  if (dollars === 0) return "$0";
  if (dollars >= 1) {
    return dollars.toLocaleString("en-US", {
      style: "currency",
      currency: "USD",
    });
  }
  const smallest = 10 ** -decimals;
  if (dollars < smallest) return `<$${smallest.toFixed(decimals)}`;
  return `$${dollars.toFixed(decimals)}`;
}

/** "1.3 s"; "n/a" when nobody timed the call. */
export function formatLatency(ms: number | null): string {
  if (ms === null) return "n/a";
  return ms < 50 ? "<0.1 s" : `${(ms / 1000).toFixed(1)} s`;
}

/** The summary as the page shows it, or null when no call was made. */
export function tracesView(summary: TraceSummary): TracesView | null {
  if (summary.calls === 0) return null;
  return {
    totals: [
      { label: "Spend", value: formatSpend(summary.dollars, 4) },
      { label: "Calls", value: count.format(summary.calls) },
      { label: "Failed", value: count.format(summary.errors) },
      { label: "Cached tokens", value: count.format(summary.cached) },
      { label: "Typical latency (p50)", value: formatLatency(summary.p50) },
      { label: "Slowest 5% (p95)", value: formatLatency(summary.p95) },
    ],
    tenants: summary.tenants.map(({ tenant, calls, dollars }) => ({
      tenant: isVisitorId(tenant) ? `Visitor ${shortTenant(tenant)}` : tenant,
      calls: count.format(calls),
      spend: formatSpend(dollars, 4),
    })),
    prompts: summary.prompts.map(({ prompt, calls, dollars, p50, p95 }) => ({
      prompt,
      calls: count.format(calls),
      spend: formatSpend(dollars, 4),
      p50: formatLatency(p50),
      p95: formatLatency(p95),
    })),
    latest: summary.latest.map((call) => ({
      id: call.id,
      name: call.name,
      model: call.model,
      at: call.at.toISOString(),
      time: `${clock.format(call.at)} UTC`,
      failure: call.ok ? null : (call.error ?? "Unknown error"),
      tenant: shortTenant(call.tenant),
      input: count.format(call.input),
      cached: count.format(call.cached),
      output: count.format(call.output),
      spend: formatSpend(call.dollars, 5),
      latency: formatLatency(call.ms),
    })),
  };
}
