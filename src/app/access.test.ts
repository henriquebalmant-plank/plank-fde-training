import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { ReactNode } from "react";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { USER_ROLES, type UserRole } from "@/lib/auth";
import { query } from "@/lib/db";
import {
  headersOf,
  renderPage,
  signInAs,
  signOut,
} from "@/lib/fixtures/signed-in";
import { isEmployeePath } from "@/lib/pages";

// Who can open each page, run each action and call each route. A new file fails
// here until it is in a table, and a table that promises more than the code
// checks fails too: each entry runs as a stranger and as the role just below.

type Access = UserRole | "public";

const PAGES: Record<string, Access> = {
  "page.tsx": "public",
  "chat/page.tsx": "public",
  "policies/page.tsx": "public",
  "policies/[slug]/page.tsx": "public",
  // A person's own memories, by the signed-in user or the visitor cookie.
  "settings/page.tsx": "public",
  "sign-in/page.tsx": "public",
  "dashboards/page.tsx": "viewer",
  "requests/page.tsx": "viewer",
  "requests/[id]/page.tsx": "viewer",
  "requests/new/page.tsx": "agent",
  "voice/page.tsx": "agent",
  "admin/page.tsx": "viewer",
  "admin/assistant/page.tsx": "viewer",
  "admin/evals/page.tsx": "viewer",
  "admin/inbox/page.tsx": "viewer",
  "admin/locations/page.tsx": "viewer",
  "admin/prompts/page.tsx": "admin",
  "admin/settings/page.tsx": "viewer",
  "admin/tickets/page.tsx": "viewer",
  "admin/traces/page.tsx": "viewer",
  "admin/users/page.tsx": "admin",
  "admin/vendors/page.tsx": "viewer",
};

const ACTIONS: Record<string, Record<string, Access>> = {
  "admin/inbox/actions.ts": {
    review: "agent",
    runReminders: "agent",
    uploadDocuments: "agent",
  },
  "admin/locations/actions.ts": { addLocation: "agent" },
  "admin/prompts/actions.ts": { createVersion: "admin", saveSplit: "admin" },
  "admin/tickets/actions.ts": { syncNow: "agent" },
  "admin/users/actions.ts": {
    addUser: "admin",
    newKey: "admin",
    revoke: "admin",
  },
  "admin/vendors/actions.ts": { addVendor: "agent" },
  "requests/[id]/actions.ts": {
    askAboutRecording: "agent",
    attachRecording: "agent",
    investigateRequest: "agent",
    setStatus: "agent",
  },
  "requests/new/actions.ts": {
    submitDocument: "agent",
    submitRequest: "agent",
  },
  // A person's own memories, by the signed-in user or the visitor cookie.
  "settings/actions.ts": {
    forgetEverything: "public",
    forgetMemory: "public",
  },
  "sign-in/actions.ts": { signIn: "public", signOut: "public" },
};

const ROUTES: Record<string, Record<string, Access>> = {
  "api/admin/locations/route.ts": { GET: "viewer", POST: "agent" },
  "api/admin/vendors/route.ts": { GET: "viewer", POST: "agent" },
  "api/chat/route.ts": { POST: "public" },
  "api/documents/route.ts": { POST: "agent" },
  "api/generate/route.ts": { POST: "viewer" },
  "api/health/route.ts": { GET: "public" },
  // Signed by Inngest and by GitHub, which their own tests cover.
  "api/inngest/route.ts": { GET: "public", POST: "public", PUT: "public" },
  "api/intake/route.ts": { POST: "agent" },
  "api/requests/route.ts": { GET: "viewer", POST: "agent" },
  "api/voice/route.ts": { POST: "agent" },
  "api/webhooks/github/route.ts": { POST: "public" },
};

vi.mock("@/lib/db", { spy: true });
vi.mock("next/headers", async () => {
  const fixture = await import("@/lib/fixtures/signed-in");
  return fixture.nextHeaders;
});
// connection() throws outside a request.
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  connection: async () => {},
}));

const app = fileURLToPath(new URL(".", import.meta.url));
const filesNamed = (pattern: string) =>
  globSync(pattern, { cwd: app }).toSorted();

type Handler = (...args: unknown[]) => Promise<unknown>;

// Loaded here and not in a test, whose time limit is for what it checks.
const modules = new Map<string, Record<string, Handler>>(
  await Promise.all(
    Object.keys({ ...PAGES, ...ACTIONS, ...ROUTES }).map(
      async (file) =>
        [file, await import(/* @vite-ignore */ `${app}${file}`)] as const,
    ),
  ),
);
const load = (file: string) => modules.get(file) ?? {};

const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];

/** The entries that need a role, as rows of file, name and role. */
const checked = (table: Record<string, Record<string, Access>>) =>
  Object.entries(table).flatMap(([file, names]) =>
    Object.entries(names).flatMap(([name, role]) =>
      role === "public" ? [] : [{ file, name, role }],
    ),
  );

/** The role just below, or undefined when that is a stranger. */
const below = (role: UserRole): UserRole | undefined =>
  USER_ROLES[USER_ROLES.indexOf(role) - 1];

const digest = (error: unknown) =>
  String((error as { digest?: unknown } | undefined)?.digest);

const SIGN_IN = /^NEXT_REDIRECT;[^;]+;\/sign-in;/;
const FORBIDDEN = "NEXT_HTTP_ERROR_FALLBACK;403";

/** The tables that were read or written, other than the ones for sign-in. */
const otherQueries = () =>
  vi
    .mocked(query)
    .mock.calls.map(([sql]) => sql)
    .filter((sql) => !/\b(users|keys|sessions)\b/.test(sql));

beforeAll(async () => {
  // Starts the database.
  await query("select 1");
  // As next.config.ts does for the app.
  vi.stubEnv("__NEXT_EXPERIMENTAL_AUTH_INTERRUPTS", "true");
});
afterAll(() => {
  vi.unstubAllEnvs();
});
beforeEach(() => {
  signOut();
  vi.mocked(query).mockClear();
});

test("every page, action file and route is in a table", () => {
  expect(filesNamed("**/page.tsx")).toEqual(Object.keys(PAGES).toSorted());
  expect(filesNamed("**/actions.ts")).toEqual(Object.keys(ACTIONS).toSorted());
  expect(filesNamed("**/route.ts")).toEqual(Object.keys(ROUTES).toSorted());
});

test("no other file in the app has Server Actions", () => {
  const files = filesNamed("../**/*.{ts,tsx}").filter(
    (file) =>
      !file.includes(".test.") &&
      /^\s*["']use server["'];?\s*$/m.test(readFileSync(app + file, "utf8")),
  );
  expect(files.map((file) => file.replace("../app/", ""))).toEqual(
    Object.keys(ACTIONS).toSorted(),
  );
});

test.each(Object.keys(ACTIONS))("%s has the actions listed", (file) => {
  expect(Object.keys(load(file)).toSorted()).toEqual(
    Object.keys(ACTIONS[file]).toSorted(),
  );
});

test.each(Object.keys(ROUTES))("%s has the methods listed", (file) => {
  const names = Object.keys(load(file));
  expect(names.filter((name) => METHODS.includes(name)).toSorted()).toEqual(
    Object.keys(ROUTES[file]).toSorted(),
  );
});

test.each(checked(ROUTES))(
  "$name $file needs the role $role",
  async ({ file, name, role }) => {
    const handler = load(file)[name];
    const call = async (as?: UserRole) =>
      (await handler(
        new Request("http://localhost/api", {
          method: name,
          headers: await headersOf(as),
        }),
      )) as Response;

    expect((await call()).status).toBe(401);
    expect(query).not.toHaveBeenCalled();
    const lower = below(role);
    if (lower) expect((await call(lower)).status).toBe(403);
    expect(otherQueries()).toEqual([]);
  },
);

test.each(checked(ACTIONS))(
  "$name in $file needs the role $role",
  async ({ file, name, role }) => {
    const action = load(file)[name];
    // Each action gets as many arguments as it could want.
    const thrown = () =>
      action("an-id", new FormData(), new FormData()).then(
        () => undefined,
        (error: unknown) => digest(error),
      );

    expect(await thrown()).toMatch(SIGN_IN);
    expect(query).not.toHaveBeenCalled();
    const lower = below(role);
    if (lower) {
      await signInAs(lower);
      expect(await thrown()).toBe(FORBIDDEN);
    }
    expect(otherQueries()).toEqual([]);
  },
);

test.each(
  Object.entries(PAGES).flatMap(([file, role]) =>
    role === "public" ? [] : [{ file, role }],
  ),
)("$file needs the role $role", async ({ file, role }) => {
  const Page = load(file).default as unknown as (props: object) => ReactNode;
  const digests = async () => {
    const page = Page({
      params: Promise.resolve({ id: crypto.randomUUID() }),
      searchParams: Promise.resolve({}),
    });
    const { errors } = await renderPage(page);
    return [...new Set(errors.map(digest))];
  };

  const [first, ...rest] = await digests();
  expect(first).toMatch(SIGN_IN);
  expect(rest).toEqual([]);
  expect(query).not.toHaveBeenCalled();
  const lower = below(role);
  if (lower) {
    await signInAs(lower);
    expect(await digests()).toEqual([FORBIDDEN]);
  }
  expect(otherQueries()).toEqual([]);
});

test("Proxy asks for a sign-in on the pages that need a role, and no others", () => {
  for (const [file, role] of Object.entries(PAGES)) {
    const path = `/${file.replace(/\/?page\.tsx$/, "")}`;
    expect([path, isEmployeePath(path)]).toEqual([path, role !== "public"]);
  }
});
