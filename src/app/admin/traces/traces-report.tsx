import type { ReactNode } from "react";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { TraceSummary } from "@/lib/tracing";

import { tracesView, type TracesView } from "./trace-view";

const CELL = "py-3 pr-4 pl-0 align-top whitespace-normal last:pr-0";
const HEAD =
  "h-auto py-3 pr-4 pl-0 text-[13px] text-muted-foreground last:pr-0";
const NUMBER = "text-right tabular-nums";
const TABLE = "table-fixed text-[15px]/5.5";

/** The totals, spend by tenant and by prompt version, and the latest calls. */
export function TracesReport({ summary }: { summary: TraceSummary }) {
  const view = tracesView(summary);
  if (!view) {
    return (
      <p className="rounded-[10px] border border-dashed border-input px-6 py-12 text-center text-[15px] text-muted-foreground">
        No model calls in the last 24 hours.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-10">
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-6">
        {view.totals.map(({ label, value }) => (
          <div key={label} className="flex flex-col gap-0.5">
            <dt className="text-[13px]/5 text-muted-foreground">{label}</dt>
            <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      <Section id="tenants" title="Spend by tenant">
        <Table aria-labelledby="tenants" className={`${TABLE} min-w-[420px]`}>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <Head className="w-1/2">Tenant</Head>
              <Head className={`${NUMBER} w-1/4`}>Calls</Head>
              <Head className={`${NUMBER} w-1/4`}>Spend</Head>
            </TableRow>
          </TableHeader>
          <TableBody>
            {/* By index: two visitors can share their first 8 characters. */}
            {view.tenants.map(({ tenant, calls, spend }, index) => (
              <TableRow key={index} className="hover:bg-transparent">
                <RowHead>{tenant}</RowHead>
                <NumberCell>{calls}</NumberCell>
                <NumberCell>{spend}</NumberCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Section>

      {view.prompts.length > 0 && (
        <Section
          id="prompts"
          title="Prompt versions"
          note="Compare spend and latency before you move traffic."
        >
          <Table aria-labelledby="prompts" className={`${TABLE} min-w-[520px]`}>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <Head className="w-[36%]">Version</Head>
                <Head className={`${NUMBER} w-[14%]`}>Calls</Head>
                <Head className={`${NUMBER} w-[18%]`}>Spend</Head>
                <Head className={`${NUMBER} w-[16%]`}>p50</Head>
                <Head className={`${NUMBER} w-[16%]`}>p95</Head>
              </TableRow>
            </TableHeader>
            <TableBody>
              {view.prompts.map(({ prompt, calls, spend, p50, p95 }) => (
                <TableRow key={prompt} className="hover:bg-transparent">
                  <RowHead>{prompt}</RowHead>
                  <NumberCell>{calls}</NumberCell>
                  <NumberCell>{spend}</NumberCell>
                  <NumberCell>{p50}</NumberCell>
                  <NumberCell>{p95}</NumberCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
      )}

      <Section id="latest" title="Latest calls">
        <Table aria-labelledby="latest" className={`${TABLE} min-w-[700px]`}>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <Head className="w-[28%]">Call</Head>
              <Head className="w-[17%]">Tenant</Head>
              <Head className={`${NUMBER} w-[11%]`}>Input</Head>
              <Head className={`${NUMBER} w-[11%]`}>Cached</Head>
              <Head className={`${NUMBER} w-[11%]`}>Output</Head>
              <Head className={`${NUMBER} w-[12%]`}>Spend</Head>
              <Head className={`${NUMBER} w-[10%]`}>Latency</Head>
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.latest.map((call) => (
              <CallRow key={call.id} call={call} />
            ))}
          </TableBody>
        </Table>
      </Section>
    </div>
  );
}

function CallRow({ call }: { call: TracesView["latest"][number] }) {
  return (
    <TableRow className="hover:bg-transparent">
      <RowHead>
        {call.name}
        <div className="text-[13px]/5 font-normal text-muted-foreground">
          {call.model}
          <br />
          <time dateTime={call.at}>{call.time}</time>
        </div>
        {call.failure && (
          <div className="text-[13px]/5 text-chat-danger">
            Failed: {call.failure}
          </div>
        )}
      </RowHead>
      <TableCell className={`${CELL} wrap-anywhere`}>{call.tenant}</TableCell>
      <NumberCell>{call.input}</NumberCell>
      <NumberCell>{call.cached}</NumberCell>
      <NumberCell>{call.output}</NumberCell>
      <NumberCell>{call.spend}</NumberCell>
      <NumberCell>{call.latency}</NumberCell>
    </TableRow>
  );
}

function Section({
  id,
  title,
  note,
  children,
}: {
  id: string;
  title: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div>
        <h2 id={id} className="text-lg/6.5 font-semibold">
          {title}
        </h2>
        {note && <p className="mt-0.5 text-sm text-muted-foreground">{note}</p>}
      </div>
      {children}
    </section>
  );
}

function Head({
  className,
  children,
}: {
  className: string;
  children: ReactNode;
}) {
  return (
    <TableHead scope="col" className={`${HEAD} ${className}`}>
      {children}
    </TableHead>
  );
}

function RowHead({ children }: { children: ReactNode }) {
  return (
    <TableHead
      scope="row"
      className={`${CELL} h-auto font-medium wrap-anywhere`}
    >
      {children}
    </TableHead>
  );
}

function NumberCell({ children }: { children: ReactNode }) {
  return <TableCell className={`${CELL} ${NUMBER}`}>{children}</TableCell>;
}
