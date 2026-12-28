import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { Scoreboard } from "@/lib/scoreboard";
import type { Failover } from "@/lib/tracing";

import {
  CELL,
  Head,
  NUMBER,
  NumberCell,
  RowHead,
  Section,
  TABLE,
} from "../report-table";
import {
  evalsView,
  fleetView,
  frameworksView,
  GATE,
  type FrameworkView,
  type TaskView,
} from "./evals-view";
import { Sparkline } from "./sparkline";

const SMALL = "text-[13px]/5";
const TEXT = `${CELL} wrap-anywhere`;

/** Each task's score and runs, then the fallbacks, frameworks and fleet. */
export function EvalsReport({
  scoreboard,
  fallbacks,
}: {
  scoreboard: Scoreboard;
  fallbacks: readonly Failover[];
}) {
  const tasks = evalsView(scoreboard.runs);
  const { frameworks, fleet } = scoreboard;
  return (
    <div className="flex flex-col gap-10">
      {tasks.length > 0 ? (
        <Tiles tasks={tasks} />
      ) : (
        <p className="rounded-[10px] border border-dashed border-input px-6 py-12 text-center text-[15px] text-muted-foreground">
          No runs recorded yet. Record one with{" "}
          <code className="font-mono text-sm font-medium text-foreground">
            pnpm eval --task all --record
          </code>
          .
        </p>
      )}
      {tasks.map((task) => (
        <Runs key={task.task} task={task} />
      ))}
      <Fallbacks calls={fallbacks} />
      {frameworks && (
        <Frameworks
          rows={frameworksView(frameworks)}
          questions={frameworks[0]?.questions ?? 0}
        />
      )}
      {fleet && (
        <Section
          id="fleet"
          title="Agent fleet"
          note="The last run of coding agents, from brief to merge."
        >
          <dl className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-6">
            {fleetView(fleet).map(({ label, value }) => (
              <div key={label} className="flex flex-col gap-0.5">
                <dt className={`${SMALL} text-muted-foreground`}>{label}</dt>
                <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}
    </div>
  );
}

function Tiles({ tasks }: { tasks: TaskView[] }) {
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-6">
        {tasks.map(({ task, label, score, margin, means, note, failed }) => (
          <div key={task} className="flex flex-col gap-1.5">
            <dt className={`${SMALL} text-muted-foreground`}>{label}</dt>
            <dd className="flex flex-col gap-1.5">
              <div className="text-2xl font-semibold tabular-nums">
                {score}{" "}
                <span className="text-[15px] font-normal text-muted-foreground">
                  {margin}
                </span>
              </div>
              <Sparkline label={label} means={means} />
              <div
                className={`${SMALL} ${failed ? "font-medium text-chat-danger" : "text-muted-foreground"}`}
              >
                {note}
              </div>
            </dd>
          </div>
        ))}
      </dl>
      <p className={`${SMALL} text-muted-foreground`}>
        Lines show the last runs. Dashed: the gate, {GATE.toFixed(2)}. A pull
        request below it, or with a hard failure, fails.
      </p>
    </div>
  );
}

function Runs({ task }: { task: TaskView }) {
  return (
    <Section id={`${task.task}-runs`} title={`${task.label} runs`}>
      <Table className={`${TABLE} min-w-[620px]`}>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <Head className="w-[32%]">Run</Head>
            <Head className={`${NUMBER} w-1/5`}>Answers</Head>
            <Head className={`${NUMBER} w-[18%]`}>Score</Head>
            <Head className={`${NUMBER} w-[18%]`}>Hard failures</Head>
            <Head className={`${NUMBER} w-[12%]`}>Spend</Head>
          </TableRow>
        </TableHeader>
        <TableBody>
          {task.runs.map((run) => (
            <TableRow key={run.at} className="hover:bg-transparent">
              <RowHead>
                <time dateTime={run.at}>{run.time}</time>
                <div className={`${SMALL} font-normal text-muted-foreground`}>
                  {run.commit}
                  <br />
                  {run.route}
                </div>
                {run.failures.length > 0 && (
                  <div className={`${SMALL} text-chat-danger`}>
                    Failed: {run.failures.join(", ")}
                  </div>
                )}
              </RowHead>
              <NumberCell>{run.answers}</NumberCell>
              <NumberCell>
                {run.score}{" "}
                <span className="text-muted-foreground">{run.margin}</span>
              </NumberCell>
              <NumberCell>{run.failures.length}</NumberCell>
              <NumberCell>{run.spend}</NumberCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  );
}

function Fallbacks({ calls }: { calls: readonly Failover[] }) {
  return (
    <Section
      id="fallbacks"
      title="Fallbacks"
      note="Calls in the last 24 hours that moved to another model because the first one failed."
    >
      {calls.length === 0 ? (
        <p className="text-[15px]/5.5">None.</p>
      ) : (
        <Table className={`${TABLE} min-w-[560px]`}>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <Head className="w-[18%]">Call</Head>
              <Head className="w-[27%]">From</Head>
              <Head className="w-[27%]">To</Head>
              <Head className="w-[18%]">Reason</Head>
              <Head className={`${NUMBER} w-[10%]`}>Calls</Head>
            </TableRow>
          </TableHeader>
          <TableBody>
            {calls.map((call) => (
              <TableRow
                key={[call.name, call.from, call.to, call.reason].join()}
                className="hover:bg-transparent"
              >
                <RowHead>{call.name}</RowHead>
                <TableCell className={TEXT}>{call.from}</TableCell>
                <TableCell className={TEXT}>{call.to}</TableCell>
                <TableCell className={TEXT}>{call.reason}</TableCell>
                <NumberCell>{call.calls.toLocaleString("en-US")}</NumberCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Section>
  );
}

function Frameworks({
  rows,
  questions,
}: {
  rows: FrameworkView[];
  questions: number;
}) {
  return (
    <Section
      id="frameworks"
      title="Agent frameworks"
      note={`The same research agent on each one, averaged over ${questions} questions.`}
    >
      <Table className={`${TABLE} min-w-[520px]`}>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <Head className="w-2/5">Framework</Head>
            <Head className={`${NUMBER} w-1/5`}>Time</Head>
            <Head className={`${NUMBER} w-1/5`}>Tool calls</Head>
            <Head className={`${NUMBER} w-1/5`}>Spend</Head>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ name, time, toolCalls, spend }) => (
            <TableRow key={name} className="hover:bg-transparent">
              <RowHead>{name}</RowHead>
              <NumberCell>{time}</NumberCell>
              <NumberCell>{toolCalls}</NumberCell>
              <NumberCell>{spend}</NumberCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  );
}
