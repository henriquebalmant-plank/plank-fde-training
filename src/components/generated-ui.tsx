"use client";

import {
  createStateStore,
  type Spec,
  type StateStore,
} from "@json-render/core";
import {
  ActionProvider,
  defineRegistry,
  Renderer,
  StateProvider,
  useBoundProp,
  useStateStore,
  ValidationProvider,
  VisibilityProvider,
  type BaseComponentProps,
  type SetState,
} from "@json-render/react";
import { cn } from "cn";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { z } from "zod";

import type { ErrorResponse } from "@/app/api/requests/types";
import {
  BarChart,
  LineChart,
  PieChart,
  Timeline,
  type Point,
  type Tone,
} from "@/components/charts";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import {
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { catalogFor } from "@/lib/catalog";
import {
  PRIORITY_LABELS,
  RequestDraft,
  STATUS_LABELS,
  type Priority,
  type TeamLabels,
} from "@/lib/request-model";

// The model writes the props, and nothing checks them before they get here:
// an element can arrive before the state it reads, or with the wrong type.
// A component that throws stays hidden until its element changes, so these
// components never trust a list or an enum.

// Without teams: only the prompt names them, and the server writes that.
const catalog = catalogFor([]);

/** The customer's teams, for the components that the registry renders. */
const TeamLabelsContext = createContext<TeamLabels>({});

type Components = typeof catalog.data.components;
type Props<K extends keyof Components> = BaseComponentProps<
  z.infer<Components[K]["props"]>
>;

/** The list without its gaps, or an empty one until the list arrives. */
function list<T>(value: T[] | null | undefined): T[] {
  return Array.isArray(value) ? value.filter((item) => item != null) : [];
}

const TONES: Record<Tone, string> = {
  neutral: "bg-[#f0f0f0] text-[#404040]",
  info: "bg-[#e8edfb] text-[#1a43b8]",
  success: "bg-[#e2f3ec] text-[#0b5c43]",
  warning: "bg-[#fdf0d9] text-[#7a4a00]",
  danger: "bg-[#fde8e8] text-[#a80006]",
};

const PRIORITY_TONES: Record<Priority, Tone> = {
  urgent: "danger",
  high: "warning",
  medium: "neutral",
  low: "neutral",
};

// Layout

function PageView({ props, children }: Props<"Page">) {
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div>
        <h2 className="text-[28px] leading-[1.15] font-semibold tracking-tight">
          {props.title}
        </h2>
        {props.description && (
          <p className="mt-1.5 text-[15px] text-[#595959]">
            {props.description}
          </p>
        )}
      </div>
      {children}
    </div>
  );
}

const GAPS = { sm: "gap-2", md: "gap-4", lg: "gap-6" };

function StackView({ props, children }: Props<"Stack">) {
  return (
    <div
      className={cn(
        "flex min-w-0",
        props.direction === "horizontal"
          ? "flex-row flex-wrap items-center"
          : "flex-col",
        GAPS[props.gap] ?? GAPS.md,
      )}
    >
      {children}
    </div>
  );
}

// Fewer columns on a phone: four metrics sit two by two, two cards stack.
const COLUMNS: Record<number, string> = {
  2: "sm:grid-cols-2",
  3: "sm:grid-cols-3",
  4: "grid-cols-2 lg:grid-cols-4",
};

function GridView({ props, children }: Props<"Grid">) {
  return (
    <div
      className={cn(
        "grid gap-3 *:min-w-0 sm:gap-4",
        COLUMNS[props.columns] ?? COLUMNS[2],
      )}
    >
      {children}
    </div>
  );
}

function CardView({ props, children }: Props<"Card">) {
  return (
    <Card className="border ring-0 [--card-spacing:18px]">
      {(props.title || props.description) && (
        <CardHeader>
          {props.title && (
            <CardTitle className="font-semibold">
              <h3>{props.title}</h3>
            </CardTitle>
          )}
          {props.description && (
            <CardDescription className="text-[#595959]">
              {props.description}
            </CardDescription>
          )}
        </CardHeader>
      )}
      <CardContent className="flex min-w-0 flex-col gap-4">
        {children}
      </CardContent>
    </Card>
  );
}

// Text and numbers

function HeadingView({ props }: Props<"Heading">) {
  return props.level === "3" ? (
    <h3 className="text-base font-semibold">{props.text}</h3>
  ) : (
    <h2 className="text-xl font-semibold tracking-tight">{props.text}</h2>
  );
}

function TextView({ props }: Props<"Text">) {
  return (
    <p className={cn("text-[15px]", props.muted && "text-[#595959]")}>
      {props.text}
    </p>
  );
}

// Never rounds: grouping the digits is all it does.
const numberFormat = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 20,
});

function MetricView({ props }: Props<"Metric">) {
  return (
    <div
      className={cn(
        "rounded-xl p-4",
        props.highlight ? "bg-chat-accent text-white" : "bg-muted",
      )}
    >
      <div className="text-sm font-medium">{props.label}</div>
      <div className="mt-1.5 text-4xl leading-none font-semibold tracking-tight wrap-anywhere tabular-nums">
        {typeof props.value === "number"
          ? numberFormat.format(props.value)
          : props.value}
      </div>
      {props.detail && (
        <div
          className={cn(
            "mt-2 text-[13px]",
            !props.highlight && "text-[#595959]",
          )}
        >
          {props.detail}
        </div>
      )}
    </div>
  );
}

function ProgressView({ props }: Props<"Progress">) {
  const value = Number.isFinite(props.value)
    ? Math.min(100, Math.max(0, props.value))
    : null;
  return (
    <Progress
      value={value}
      className="gap-2 **:data-[slot=progress-indicator]:bg-chat-accent **:data-[slot=progress-track]:h-2 **:data-[slot=progress-track]:bg-[#e8edfb]"
    >
      <ProgressLabel>{props.label}</ProgressLabel>
      <ProgressValue className="font-semibold text-foreground" />
    </Progress>
  );
}

function ToneBadge({ text, tone }: { text: string; tone: Tone }) {
  return (
    <Badge
      className={cn(
        "h-auto rounded-md text-[13px]",
        TONES[tone] ?? TONES.neutral,
      )}
    >
      {text}
    </Badge>
  );
}

function AlertView({ props }: Props<"Alert">) {
  return (
    <Alert
      // Only a problem interrupts a screen reader; the rest wait their turn.
      role={props.tone === "danger" ? "alert" : "status"}
      className={cn(
        "rounded-[10px] border-0 px-3.5 py-3",
        TONES[props.tone] ?? TONES.neutral,
      )}
    >
      <AlertTitle className="font-semibold">{props.title}</AlertTitle>
      {props.message && (
        <AlertDescription className="text-current">
          {props.message}
        </AlertDescription>
      )}
    </Alert>
  );
}

// Data

function TableView({ props }: Props<"Table">) {
  const columns = list(props.columns);
  const rows = list(props.rows);
  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          {columns.map((column, index) => (
            <TableHead
              key={index}
              scope="col"
              className="pr-3 pl-0 text-[#595959]"
            >
              {column.label}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 && (
          <TableRow className="hover:bg-transparent">
            <TableCell
              colSpan={columns.length || 1}
              className="py-2.5 pl-0 text-[#595959]"
            >
              No rows to show.
            </TableCell>
          </TableRow>
        )}
        {rows.map((row, index) => (
          <TableRow key={index} className="hover:bg-transparent">
            {columns.map((column, index) => (
              <TableCell
                key={index}
                className={cn(
                  "py-2.5 pr-3 pl-0 align-top whitespace-normal",
                  index === 0 && "font-medium",
                )}
              >
                <Cell column={column.key} value={row[column.key]} />
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** Labels for the values a request is stored with, by column. */
type CellLabels = ReadonlyMap<string, Record<string, string>>;

function useCellLabels(): CellLabels {
  const teams = useContext(TeamLabelsContext);
  return useMemo(
    () =>
      new Map<string, Record<string, string>>([
        ["team", teams],
        ["priority", PRIORITY_LABELS],
        ["status", STATUS_LABELS],
      ]),
    [teams],
  );
}

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

// The same format as /requests, UTC included.
const dateFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "UTC",
});

/** The model often copies stored values as they are; people read labels. */
function readable(
  column: string,
  text: string,
  cellLabels?: CellLabels,
): string {
  const labels = cellLabels?.get(column);
  if (labels && Object.hasOwn(labels, text)) return labels[text];
  if (TIMESTAMP.test(text) && !Number.isNaN(Date.parse(text))) {
    return dateFormat.format(new Date(text));
  }
  return text;
}

/** A cell's text, or a coloured badge for a request's priority. */
function Cell({ column, value }: { column: string; value: unknown }) {
  const cellLabels = useCellLabels();
  // React throws on an object, which would hide the whole table.
  if (value == null || typeof value === "object") return null;
  const text = readable(column, String(value), cellLabels);
  const priority = text.toLowerCase();
  if (column === "priority" && Object.hasOwn(PRIORITY_TONES, priority)) {
    return (
      <ToneBadge text={text} tone={PRIORITY_TONES[priority as Priority]} />
    );
  }
  return text;
}

/** A chart's points, with a label for each that is a stored value. */
function useLabelled(data: Point[] | null | undefined): Point[] {
  const cellLabels = useCellLabels();
  return list(data).map((point) => {
    for (const labels of cellLabels.values()) {
      if (Object.hasOwn(labels, point.label)) {
        return { ...point, label: labels[point.label] };
      }
    }
    return point;
  });
}

function BarChartView({ props }: Props<"BarChart">) {
  return <BarChart title={props.title} data={useLabelled(props.data)} />;
}

function LineChartView({ props }: Props<"LineChart">) {
  return <LineChart title={props.title} data={useLabelled(props.data)} />;
}

function PieChartView({ props }: Props<"PieChart">) {
  return <PieChart title={props.title} data={useLabelled(props.data)} />;
}

/** A timeline's items, with stored timestamps written as dates. */
function dated<T extends { date: string }>(items: T[] | null | undefined) {
  return list(items).map((item) => ({
    ...item,
    date: readable("date", item.date),
  }));
}

// Controls

/**
 * A control's value and setter. The value lives in the page's state when the
 * prop is bound to it, and here when the model forgot to bind it, so the
 * control still works.
 */
function useField<T>(value: T | null | undefined, binding: string | undefined) {
  const [bound, setBound] = useBoundProp(value ?? undefined, binding);
  const [local, setLocal] = useState<T>();
  return binding
    ? ([bound, setBound] as const)
    : ([local ?? bound, setLocal] as const);
}

function TabsView({ props, bindings }: Props<"Tabs">) {
  const [value, setValue] = useField(props.value, bindings?.value);
  return (
    <Tabs value={value ?? null} onValueChange={(next) => setValue(next)}>
      <div className="overflow-x-auto">
        <TabsList
          aria-label="View"
          className="rounded-[10px] bg-[#f0f0f0] group-data-horizontal/tabs:h-auto"
        >
          {list(props.tabs).map((tab, index) => (
            <TabsTrigger
              key={index}
              value={tab.value}
              className="h-11 rounded-lg px-4 text-[#525252]"
            >
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
    </Tabs>
  );
}

function FormView({ props, children }: Props<"Form">) {
  const titleId = useId();
  return (
    // Enter in a field presses the primary Button, which submits the form.
    // The action checks the values, so the browser's own messages stay off.
    <form
      noValidate
      aria-labelledby={props.title ? titleId : undefined}
      onSubmit={(event) => event.preventDefault()}
      className="flex w-full max-w-160 flex-col gap-4.5"
    >
      {(props.title || props.description) && (
        <div>
          {props.title && (
            <h3 id={titleId} className="text-base font-semibold">
              {props.title}
            </h3>
          )}
          {props.description && (
            <p className="mt-1 text-sm text-[#595959]">{props.description}</p>
          )}
        </div>
      )}
      {children}
    </form>
  );
}

const FIELD =
  "min-h-11 rounded-[10px] border-[#a3a3a3] px-3 text-base md:text-base";

function Field({
  id,
  label,
  children,
}: {
  id: string;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 grow flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

function InputView({ props, bindings }: Props<"Input">) {
  const id = useId();
  const [value, setValue] = useField(props.value, bindings?.value);
  return (
    <Field id={id} label={props.label}>
      <Input
        id={id}
        type={props.type}
        placeholder={props.placeholder ?? undefined}
        value={value ?? ""}
        onChange={(event) => setValue(event.target.value)}
        className={FIELD}
      />
    </Field>
  );
}

function TextareaView({ props, bindings }: Props<"Textarea">) {
  const id = useId();
  const [value, setValue] = useField(props.value, bindings?.value);
  return (
    <Field id={id} label={props.label}>
      <Textarea
        id={id}
        rows={3}
        placeholder={props.placeholder ?? undefined}
        value={value ?? ""}
        onChange={(event) => setValue(event.target.value)}
        className={cn(FIELD, "min-h-24 py-2.5")}
      />
    </Field>
  );
}

function SelectView({ props, bindings }: Props<"Select">) {
  const id = useId();
  const [value, setValue] = useField(props.value, bindings?.value);
  const options = list(props.options);
  const chosen = options.some((option) => option.value === value);
  return (
    <Field id={id} label={props.label}>
      <NativeSelect
        id={id}
        value={chosen ? value : ""}
        onChange={(event) => setValue(event.target.value)}
        className="w-full [&_select]:h-11 [&_select]:rounded-[10px] [&_select]:border-[#a3a3a3] [&_select]:px-3 [&_select]:text-base"
      >
        {/* Without this option, the browser would show the first real one as
            chosen while the page's state holds nothing. */}
        {!chosen && (
          <NativeSelectOption value="">
            {props.placeholder ?? "Choose an option"}
          </NativeSelectOption>
        )}
        {options.map((option, index) => (
          <NativeSelectOption key={index} value={option.value}>
            {option.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </Field>
  );
}

function CheckboxView({ props, bindings }: Props<"Checkbox">) {
  const [checked, setChecked] = useField(props.checked, bindings?.checked);
  return (
    <Label className="min-h-11 w-fit">
      <input
        type="checkbox"
        checked={checked === true}
        onChange={(event) => setChecked(event.target.checked)}
        className="size-4 accent-chat-accent"
      />
      {props.label}
    </Label>
  );
}

function ButtonView({ props, emit }: Props<"Button">) {
  const secondary = props.variant === "secondary";
  return (
    <Button
      type={secondary ? "button" : "submit"}
      variant={secondary ? "outline" : "default"}
      onClick={() => emit("press")}
      className={cn(
        "h-11 w-fit rounded-[10px] px-4.5",
        !secondary &&
          "bg-chat-accent font-semibold text-white hover:bg-chat-accent/90",
      )}
    >
      {props.label}
    </Button>
  );
}

// The action

type Outcome = { status: "success" | "error"; message: string };

/** Files a work request through the API and says how it went. */
async function fileRequest(
  params: Record<string, unknown> | undefined,
): Promise<Outcome> {
  const parsed = RequestDraft.safeParse({
    ...params,
    // A field nobody touched has no value in state yet. As empty text it gets
    // the schema's own message, such as "Enter a title."
    title: params?.title ?? "",
    details: params?.details ?? "",
    priority: params?.priority ?? undefined,
  });
  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0].message };
  }

  const failed = "The request wasn’t filed. Try again.";
  try {
    const response = await fetch("/api/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(parsed.data),
    });
    if (response.ok) {
      return {
        status: "success",
        message: `${parsed.data.title} is now on the requests list.`,
      };
    }
    // A crash answers with something other than JSON, caught below.
    const body: Partial<ErrorResponse> = await response.json();
    const fieldError = Object.values(body.fieldErrors ?? {}).flat()[0];
    return { status: "error", message: fieldError ?? body.error ?? failed };
  } catch {
    return { status: "error", message: failed };
  }
}

const { registry, handlers } = defineRegistry(catalog, {
  components: {
    Page: PageView,
    Stack: StackView,
    Grid: GridView,
    Card: CardView,
    Heading: HeadingView,
    Text: TextView,
    Metric: MetricView,
    Progress: ProgressView,
    Badge: ({ props }) => <ToneBadge {...props} />,
    Alert: AlertView,
    Table: TableView,
    BarChart: BarChartView,
    LineChart: LineChartView,
    PieChart: PieChartView,
    Timeline: ({ props }) => <Timeline items={dated(props.items)} />,
    Tabs: TabsView,
    Form: FormView,
    Input: InputView,
    Textarea: TextareaView,
    Select: SelectView,
    Checkbox: CheckboxView,
    Button: ButtonView,
  },
  actions: {
    submit_request: async (params, setState) => {
      const submission = await fileRequest(params);
      setState((state) => ({ ...state, submission }));
    },
  },
});

/** The page's action handlers, writing to its store. Exported for the tests. */
export function createHandlers(
  store: Pick<StateStore, "getSnapshot" | "update">,
) {
  const setState: SetState = (updater) => {
    const next = updater(store.getSnapshot());
    store.update(
      Object.fromEntries(
        Object.entries(next).map(([key, value]) => [pointer(key), value]),
      ),
    );
  };
  const { submit_request } = handlers(() => setState, store.getSnapshot);

  let filing = false;
  return {
    // A second press while the first is on its way would file it twice.
    submit_request: async (params: Record<string, unknown>) => {
      if (filing) return;
      filing = true;
      try {
        await submit_request(params);
      } finally {
        filing = false;
      }
    },
  };
}

/** Hands the actions to the page. They need the store, so it sits inside it. */
function Actions({ children }: { children: React.ReactNode }) {
  const { getSnapshot, update } = useStateStore();
  const [actions] = useState(() => createHandlers({ getSnapshot, update }));
  return <ActionProvider handlers={actions}>{children}</ActionProvider>;
}

// The page's state

type State = Record<string, unknown>;

const isRecord = (value: unknown): value is State =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A JSON Pointer to a top-level key. */
const pointer = (key: string) =>
  `/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`;

/** `live` with every change between the spec's `before` and `after` applied. */
function applyChanges(live: unknown, before: unknown, after: unknown): unknown {
  if (isRecord(live) && isRecord(before) && isRecord(after)) {
    const result = { ...live };
    for (const key of Object.keys(before)) {
      if (!Object.hasOwn(after, key)) delete result[key];
    }
    for (const key of Object.keys(after)) {
      result[key] = applyChanges(live[key], before[key], after[key]);
    }
    return result;
  }
  return JSON.stringify(before) === JSON.stringify(after) ? live : after;
}

/**
 * Moves the store from one version of the spec's state to the next. Only what
 * the spec changed is written, so an edit to the page keeps what the reader
 * typed and the tab they opened. Exported for the tests.
 */
export function syncState(store: StateStore, before: State, after: State) {
  const live = store.getSnapshot();
  const next = applyChanges(live, before, after) as State;
  store.update(
    Object.fromEntries(
      Object.keys({ ...live, ...next }).map((key) => [pointer(key), next[key]]),
    ),
  );
}

/**
 * The spec without `watch` entries that file a request: a watch runs when
 * state changes, and only a press may file one. Exported for the tests.
 */
export function withoutWatchedRequests(spec: Spec): Spec {
  const files = (binding: unknown) =>
    [binding]
      .flat()
      .some((item) => isRecord(item) && item.action === "submit_request");
  return {
    ...spec,
    elements: Object.fromEntries(
      Object.entries(spec.elements).map(([key, element]) => [
        key,
        element?.watch && Object.values(element.watch).some(files)
          ? { ...element, watch: undefined }
          : element,
      ]),
    ),
  };
}

type GeneratedUIProps = {
  spec: Spec;
  teamLabels: TeamLabels;
  streaming?: boolean;
};

/**
 * Draws a generated page from its spec, as much of it as has arrived. The
 * page's state lives as long as this component stays mounted with a root, so
 * edits keep it. To show an unrelated page, change the `key` or go through an
 * empty spec, as useUIStream does.
 */
export function GeneratedUI(props: GeneratedUIProps) {
  return props.spec.root ? <GeneratedPage {...props} /> : null;
}

function GeneratedPage({
  spec,
  teamLabels,
  streaming = false,
}: GeneratedUIProps) {
  // Our own store: the provider's misses a patch that changes an array in
  // place, because the array is still the same object. For the same reason
  // this keeps clones of the spec's state, never the state itself.
  const [seed] = useState<State>(() => structuredClone(spec.state ?? {}));
  const [store] = useState(() => createStateStore(seed));
  const applied = useRef(seed);
  useEffect(() => {
    const next = structuredClone(spec.state ?? {});
    syncState(store, applied.current, next);
    applied.current = next;
  }, [spec, store]);

  const safeSpec = useMemo(() => withoutWatchedRequests(spec), [spec]);

  return (
    <StateProvider store={store}>
      <VisibilityProvider>
        <ValidationProvider>
          <Actions>
            <TeamLabelsContext value={teamLabels}>
              <Renderer
                spec={safeSpec}
                registry={registry}
                loading={streaming}
              />
            </TeamLabelsContext>
          </Actions>
        </ValidationProvider>
      </VisibilityProvider>
    </StateProvider>
  );
}
