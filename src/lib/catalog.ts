import { defineCatalog } from "@json-render/core";
import { schema } from "@json-render/react/schema";
import { z } from "zod";

import { PRIORITIES } from "@/lib/request-model";

// The components and the action the model may use to build a page.
// catalog.prompt() turns this file into the model's instructions, so each
// description says when to use the component. Props are nullable, not optional,
// so the model sends every one. No server-only code: the browser imports it too.

const tone = z.enum(["neutral", "info", "success", "warning", "danger"]);
const points = z.array(z.object({ label: z.string(), value: z.number() }));
const chart = z.object({ title: z.string().nullable(), data: points });
const cell = z.union([z.string(), z.number(), z.null()]);

/** "low, medium, high or urgent" */
const oneOf = (values: readonly string[]) =>
  new Intl.ListFormat("en-GB", { type: "disjunction" }).format(values);

const actionsFor = (teams: readonly string[]) => ({
  // The prompt prints only an action's description, so it names the params.
  submit_request: {
    params: z.object({
      title: z.string(),
      details: z.string(),
      team: z.string(),
      priority: z.string(),
    }),
    description: `Files a work request. Params: title, details, team (${oneOf(teams)}) and priority (${oneOf(PRIORITIES)}). Pass each one from state, for example {"$state":"/form/title"}. It writes { status: "success" or "error", message } to /submission; show the message in Alerts visible on /submission/status.`,
  },
});

/**
 * The catalog whose prompt names these teams. Only the prompt does: the browser
 * builds its registry with none, and the API checks the team. Without canFile
 * the prompt has no action, for someone who may not file requests.
 */
export const catalogFor = (teams: readonly string[], canFile = true) => {
  const actions = actionsFor(teams);
  return defineCatalog(schema, {
    components: {
      // Layout
      Page: {
        props: z.object({
          title: z.string(),
          description: z.string().nullable(),
        }),
        slots: ["default"],
        description: "The root of every page. Use exactly one.",
      },
      Stack: {
        props: z.object({
          direction: z.enum(["vertical", "horizontal"]),
          gap: z.enum(["sm", "md", "lg"]),
        }),
        slots: ["default"],
        description: "Items in one column or row.",
      },
      Grid: {
        props: z.object({ columns: z.number().int().min(2).max(4) }),
        slots: ["default"],
        description: "2 to 4 equal columns, for metrics or cards side by side.",
      },
      Card: {
        props: z.object({
          title: z.string().nullable(),
          description: z.string().nullable(),
        }),
        slots: ["default"],
        description: "A titled box around one chart, table or group.",
      },

      // Text, numbers and labels
      Heading: {
        props: z.object({ text: z.string(), level: z.enum(["2", "3"]) }),
        description: "A section title.",
      },
      Text: {
        props: z.object({ text: z.string(), muted: z.boolean().nullable() }),
        description: "A short paragraph.",
      },
      Metric: {
        props: z.object({
          label: z.string(),
          value: z.union([z.string(), z.number()]),
          detail: z.string().nullable(),
          highlight: z.boolean().nullable(),
        }),
        description:
          "One headline number. Set highlight to true on at most one per page, the most important.",
      },
      Progress: {
        props: z.object({
          label: z.string(),
          value: z.number().min(0).max(100),
        }),
        description: "A share of a whole, as a percentage from 0 to 100.",
      },
      Badge: {
        props: z.object({ text: z.string(), tone }),
        description: "A one or two word status label.",
      },
      Alert: {
        props: z.object({
          title: z.string(),
          message: z.string().nullable(),
          tone,
        }),
        description: "A notice the reader must see, or the outcome of a form.",
      },

      // Data
      Table: {
        props: z.object({
          columns: z.array(z.object({ key: z.string(), label: z.string() })),
          rows: z.array(z.record(z.string(), cell)),
        }),
        description:
          "Records with several fields. Each row is keyed by the column keys.",
      },
      BarChart: {
        props: chart,
        description: "Compares amounts across categories.",
      },
      LineChart: {
        props: chart,
        description: "A trend over ordered points, such as dates.",
      },
      PieChart: {
        props: chart,
        description: "Shares of one total, for at most 6 categories.",
      },
      Timeline: {
        props: z.object({
          items: z.array(
            z.object({
              title: z.string(),
              date: z.string(),
              detail: z.string().nullable(),
              tone: tone.nullable(),
            }),
          ),
        }),
        description: "Events in time order, newest first.",
      },
      Tabs: {
        props: z.object({
          value: z.string().nullable(),
          tabs: z.array(z.object({ value: z.string(), label: z.string() })),
        }),
        description:
          "Switches between views. Bind value with $bindState, seed it in state, and give each view a visible condition on that path.",
      },

      // Forms
      Form: {
        props: z.object({
          title: z.string().nullable(),
          description: z.string().nullable(),
        }),
        slots: ["default"],
        description: "Groups fields and their submit Button.",
      },
      Input: {
        props: z.object({
          label: z.string(),
          value: z.string().nullable(),
          placeholder: z.string().nullable(),
          type: z.enum(["text", "email", "number", "date"]),
        }),
        description: "A one-line field. Bind value with $bindState.",
      },
      Textarea: {
        props: z.object({
          label: z.string(),
          value: z.string().nullable(),
          placeholder: z.string().nullable(),
        }),
        description: "A field for longer text. Bind value with $bindState.",
      },
      Select: {
        props: z.object({
          label: z.string(),
          value: z.string().nullable(),
          placeholder: z.string().nullable(),
          options: z.array(z.object({ value: z.string(), label: z.string() })),
        }),
        description: "One choice from a list. Bind value with $bindState.",
      },
      Checkbox: {
        props: z.object({
          label: z.string(),
          checked: z.boolean().nullable(),
        }),
        description: "A yes or no choice. Bind checked with $bindState.",
      },
      Button: {
        props: z.object({
          label: z.string(),
          variant: z.enum(["primary", "secondary"]),
        }),
        events: ["press"],
        description: "Runs an action on press.",
      },
    },
    actions: (canFile ? actions : {}) as typeof actions,
  });
};
