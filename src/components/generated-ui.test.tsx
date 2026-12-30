import { createStateStore, type Spec } from "@json-render/core";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";

import {
  createHandlers,
  GeneratedUI,
  syncState,
  withoutWatchedRequests,
} from "@/components/generated-ui";
import { catalogFor } from "@/lib/catalog";
import { TEAM_LABELS, TEAMS } from "@/lib/teams";

type Elements = Record<string, Partial<Spec["elements"][string]>>;

/** Renders a Page holding the given elements, in order. */
function render(elements: Elements, state?: Spec["state"]) {
  const spec = {
    root: "page",
    elements: {
      page: {
        type: "Page",
        props: { title: "The page", description: null },
        children: Object.keys(elements),
      },
      ...elements,
    },
    state,
  } as Spec;
  return renderToStaticMarkup(
    <GeneratedUI teamLabels={TEAM_LABELS} spec={spec} streaming />,
  );
}

const data = [
  { label: "Design", value: 2 },
  { label: "Finance", value: 3 },
];
const child = { children: ["child"] };

/** For each component: an element, and what its markup must contain. */
const CASES: Record<string, [Elements[string], string[]]> = {
  Page: [
    { props: { title: "Inner", description: "About" } },
    ["Inner", "About"],
  ],
  Stack: [
    { props: { direction: "horizontal", gap: "sm" }, ...child },
    ["Child"],
  ],
  Grid: [{ props: { columns: 4 }, ...child }, ["lg:grid-cols-4", "Child"]],
  Card: [
    { props: { title: "By team", description: "All of them" }, ...child },
    ["<h3>By team</h3>", "All of them", "Child"],
  ],
  Heading: [{ props: { text: "Latest", level: "3" } }, ["Latest</h3>"]],
  Text: [{ props: { text: "A paragraph", muted: true } }, ["A paragraph</p>"]],
  Metric: [
    { props: { label: "Open", value: 0, detail: "Now", highlight: true } },
    ["Open", ">0<", "Now", "bg-chat-accent"],
  ],
  Progress: [
    { props: { label: "Done", value: 24 } },
    ["Done", 'aria-valuenow="24"'],
  ],
  Badge: [{ props: { text: "Late", tone: "danger" } }, ["Late", "#a80006"]],
  Alert: [
    { props: { title: "Filed", message: "It is listed", tone: "success" } },
    ["Filed", "It is listed", 'role="status"', "#0b5c43"],
  ],
  Table: [
    {
      props: {
        columns: [
          { key: "title", label: "Title" },
          { key: "priority", label: "Priority" },
        ],
        rows: [{ title: "New router", priority: "urgent" }, { title: null }],
      },
    },
    ["Title</th>", "New router</td>", "#a80006"],
  ],
  BarChart: [{ props: { title: "Bars", data } }, ["Bars", "Design", "Finance"]],
  LineChart: [
    { props: { title: "Line", data } },
    ["Line", "Design", "Finance"],
  ],
  PieChart: [{ props: { title: "Pie", data } }, ["Pie", "Design", "Finance"]],
  Timeline: [
    {
      props: {
        items: [{ title: "Filed", date: "21 Dec", detail: null, tone: "info" }],
      },
    },
    ["Filed", "21 Dec"],
  ],
  Tabs: [
    {
      props: {
        value: "team",
        tabs: [
          { value: "team", label: "By team" },
          { value: "status", label: "By status" },
        ],
      },
    },
    ['role="tablist"', "By team", "By status"],
  ],
  Form: [
    { props: { title: "New request", description: "Ask" }, ...child },
    ["<form", "New request", "Ask", "Child"],
  ],
  Input: [
    {
      props: {
        label: "Email",
        value: "a@b.co",
        placeholder: "Yours",
        type: "email",
      },
    },
    ["Email</label>", 'type="email"', 'value="a@b.co"', 'placeholder="Yours"'],
  ],
  Textarea: [
    { props: { label: "Details", value: "Long", placeholder: null } },
    ["Details</label>", "Long</textarea>"],
  ],
  Select: [
    {
      props: {
        label: "Team",
        value: "design",
        placeholder: null,
        options: [{ value: "design", label: "Design" }],
      },
    },
    ["Team</label>", 'value="design" selected=""'],
  ],
  Checkbox: [
    { props: { label: "Urgent", checked: true } },
    ['type="checkbox"', 'checked=""', "Urgent</label>"],
  ],
  Button: [{ props: { label: "File it", variant: "primary" } }, ["File it"]],
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("GeneratedUI", () => {
  test("has a case for every component in the catalog", () => {
    expect(Object.keys(CASES).sort()).toEqual(
      [...catalogFor(TEAMS).componentNames].sort(),
    );
  });

  test.each(Object.entries(CASES))(
    "renders %s",
    (type, [element, expected]) => {
      const html = render({
        it: { type, ...element },
        child: { type: "Text", props: { text: "Child", muted: null } },
      });
      for (const part of expected) expect(html).toContain(part);
    },
  );

  test.each(Object.keys(CASES))(
    "%s renders before its props have arrived",
    (type) => {
      // The server renderer has no error boundary: a component that throws
      // fails the test.
      const missing = { $state: "/not/here/yet" };
      expect(() => render({ it: { type, props: {} } })).not.toThrow();
      expect(() =>
        render({
          it: {
            type,
            props: {
              columns: missing,
              data: missing,
              items: missing,
              options: missing,
              rows: missing,
              tabs: missing,
            },
          },
        }),
      ).not.toThrow();
    },
  );

  test("a missing child doesn't hide the rest of the page", () => {
    const html = render({
      row: {
        type: "Stack",
        props: { direction: "vertical", gap: "md" },
        children: ["gone", "here"],
      },
      here: { type: "Text", props: { text: "Still here", muted: null } },
    });
    expect(html).toContain("Still here");
  });

  test("renders nothing until the root arrives", () => {
    expect(
      renderToStaticMarkup(
        <GeneratedUI
          teamLabels={TEAM_LABELS}
          spec={{ root: "", elements: {} }}
        />,
      ),
    ).toBe("");
  });

  test("a table cell holding an object is blank, not an error", () => {
    const html = render({
      it: {
        type: "Table",
        props: {
          columns: [{ key: "a", label: "A" }],
          rows: [{ a: { b: 1 } }, { a: "fine" }, null],
        },
      },
    });
    expect(html).toContain("fine");
  });

  test("fields and tabs read the state they are bound to", () => {
    const html = render(
      {
        title: {
          type: "Input",
          props: {
            label: "Title",
            value: { $bindState: "/form/title" },
            type: "text",
          },
        },
        tabs: {
          type: "Tabs",
          props: {
            value: { $bindState: "/view" },
            tabs: [
              { value: "team", label: "By team" },
              { value: "status", label: "By status" },
            ],
          },
        },
        team: {
          type: "Text",
          props: { text: "Team view" },
          visible: { $state: "/view", eq: "team" },
        },
        status: {
          type: "Text",
          props: { text: "Status view" },
          visible: { $state: "/view", eq: "status" },
        },
      },
      { form: { title: "New router" }, view: "status" },
    );
    expect(html).toContain('value="New router"');
    expect(html).toContain("Status view");
    expect(html).not.toContain("Team view");
  });

  test("a select with no value shows a prompt, not its first option", () => {
    const html = render({
      it: {
        type: "Select",
        props: {
          label: "Team",
          value: { $bindState: "/form/team" },
          options: [{ value: "design", label: "Design" }],
        },
      },
    });
    expect(html).toContain('value="" selected="">Choose an option');
  });
});

describe("syncState", () => {
  test("adds what streamed in, also inside an array", () => {
    const store = createStateStore({ rows: [1] });
    syncState(store, { rows: [1] }, { rows: [1, 2], "a/b": 3 });
    expect(store.getSnapshot()).toEqual({ rows: [1, 2], "a/b": 3 });
  });

  test("an edit keeps what the reader typed and the last outcome", () => {
    const store = createStateStore({ form: { title: "" } });
    store.set("/form/title", "New router");
    store.set("/submission", { status: "error", message: "Choose a team." });
    syncState(
      store,
      { form: { title: "" } },
      { form: { title: "", due: "Friday" } },
    );
    expect(store.getSnapshot()).toEqual({
      form: { title: "New router", due: "Friday" },
      submission: { status: "error", message: "Choose a team." },
    });
  });

  test("an edit that changes or removes a value wins", () => {
    const store = createStateStore({ view: "team", form: { a: 1, b: 2 } });
    store.set("/view", "status");
    syncState(
      store,
      { view: "team", form: { a: 1, b: 2 } },
      { view: "priority", form: { a: 1 } },
    );
    expect(store.getSnapshot()).toEqual({ view: "priority", form: { a: 1 } });
  });
});

test("withoutWatchedRequests drops only the watches that file a request", () => {
  const element = { type: "Text", props: {} };
  const reset = { "/a": { action: "setState", params: {} } };
  const files = {
    "/a": [{ action: "setState" }, { action: "submit_request" }],
  };
  const spec: Spec = {
    root: "a",
    elements: {
      a: { ...element, watch: reset },
      b: { ...element, watch: files },
    },
  };
  const { elements } = withoutWatchedRequests(spec);
  expect(elements.a.watch).toEqual(reset);
  expect(elements.b.watch).toBeUndefined();
});

describe("submit_request", () => {
  const params = {
    title: "Second monitor",
    details: "For the support desk.",
    team: "operations",
    priority: "medium",
  };

  function setup(respond: () => Promise<Response>) {
    const fetch = vi.fn<typeof globalThis.fetch>(respond);
    vi.stubGlobal("fetch", fetch);
    const store = createStateStore({ form: params });
    return { fetch, store, ...createHandlers(store) };
  }

  test("posts the request and reports success", async () => {
    const { fetch, store, submit_request } = setup(async () =>
      Response.json({ request: {} }, { status: 201 }),
    );
    await submit_request(params);

    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("/api/requests");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual(params);
    expect(store.getSnapshot()).toEqual({
      form: params,
      submission: {
        status: "success",
        message: "Second monitor is now on the requests list.",
      },
    });
  });

  test.each([
    ["an untouched title", { title: undefined }, "Enter a title."],
    ["an empty title", { title: " " }, "Enter a title."],
    ["no team", { team: null }, "Choose a team."],
    ["an unknown priority", { priority: "asap" }, "Choose a priority."],
  ])("reports %s without posting", async (_, change, message) => {
    const { fetch, store, submit_request } = setup(async () =>
      Response.error(),
    );
    await submit_request({ ...params, ...change });

    expect(fetch).not.toHaveBeenCalled();
    expect(store.getSnapshot()).toEqual({
      form: params,
      submission: { status: "error", message },
    });
  });

  test.each([
    [
      "the route's field error",
      async () =>
        Response.json(
          { error: "Invalid request.", fieldErrors: { title: ["Too long."] } },
          { status: 400 },
        ),
      "Too long.",
    ],
    [
      "the route's error",
      async () => Response.json({ error: "Too big." }, { status: 413 }),
      "Too big.",
    ],
    [
      "a crash that isn't JSON",
      async () => new Response("<h1>500</h1>", { status: 500 }),
      "The request wasn’t filed. Try again.",
    ],
    [
      "a lost connection",
      async () => Promise.reject(new TypeError("Failed to fetch")),
      "The request wasn’t filed. Try again.",
    ],
  ])("reports %s", async (_, respond, message) => {
    const { store, submit_request } = setup(respond);
    await submit_request(params);
    expect(store.get("/submission")).toEqual({ status: "error", message });
    expect(store.get("/form")).toEqual(params);
  });

  test("ignores a second press while the first is in flight", async () => {
    const { fetch, submit_request } = setup(async () =>
      Response.json({ request: {} }, { status: 201 }),
    );
    await Promise.all([submit_request(params), submit_request(params)]);
    expect(fetch).toHaveBeenCalledTimes(1);

    await submit_request(params);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

test("a table shows stored values as people read them", () => {
  const html = render({
    table: {
      type: "Table",
      props: {
        columns: ["title", "team", "status", "createdAt"].map((key) => ({
          key,
          label: key,
        })),
        rows: [
          {
            title: "open",
            team: "people",
            status: "in_progress",
            createdAt: "2026-12-21T16:23:14.428Z",
          },
          { title: "constructor", team: "constructor", status: "Blocked" },
        ],
      },
      children: [],
    },
  });

  expect(html).toContain(">People<");
  expect(html).toContain(">In progress<");
  expect(html).toContain(">Dec 21, 2026<");
  // Only the columns that hold stored values, and only the values they hold.
  expect(html).toContain(">open<");
  expect(html).toContain(">constructor<");
  expect(html).toContain(">Blocked<");
});

test("shows a timeline's stored dates as people read them", () => {
  const html = render({
    timeline: {
      type: "Timeline",
      props: {
        items: [
          { title: "Filed", date: "2026-12-21T16:23:14.428Z" },
          { title: "Planned", date: "21 Dec" },
        ],
      },
    },
  });

  expect(html).toContain("Dec 21, 2026");
  expect(html).not.toContain("T16:23");
  expect(html).toContain(">21 Dec<");
});

test("shows a chart's stored labels as people read them", () => {
  const data = ["in_progress", "people", "urgent", "21 Dec", "constructor"].map(
    (label) => ({ label, value: 1 }),
  );

  for (const type of ["BarChart", "LineChart", "PieChart"]) {
    const html = render({ chart: { type, props: { title: null, data } } });

    expect(html).toContain(">In progress<");
    expect(html).toContain(">People<");
    expect(html).toContain(">Urgent<");
    expect(html).toContain(">21 Dec<");
    expect(html).toContain(">constructor<");
    expect(html).not.toContain("in_progress");
  }
});

test("groups the digits of a numeric metric, and leaves text alone", () => {
  const html = render(
    Object.fromEntries(
      [12345, 0.12345, "24%", "12345"].map((value, index) => [
        `metric${index}`,
        { type: "Metric", props: { label: "Total", value } },
      ]),
    ),
  );

  expect(html).toContain(">12,345<");
  // Grouping never rounds.
  expect(html).toContain(">0.12345<");
  expect(html).toContain(">24%<");
  expect(html).toContain(">12345<");
});

test("says when a table has no rows", () => {
  const table = (rows: unknown) =>
    render({
      table: {
        type: "Table",
        props: { columns: [{ key: "title", label: "Title" }], rows },
      },
    });

  expect(table([])).toContain("No rows to show.");
  expect(table([])).toContain("Title</th>");
  expect(table([{ title: "New router" }])).not.toContain("No rows to show.");
});
