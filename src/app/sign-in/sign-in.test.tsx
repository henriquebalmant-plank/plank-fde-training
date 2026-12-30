import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { createUser, issueKey, SESSION_COOKIE, userOf } from "@/lib/auth";
import { query } from "@/lib/db";
import { renderPage } from "@/lib/fixtures/signed-in";

import { signIn, signOut } from "./actions";
import SignInPage from "./page";
import { SignInFormView } from "./sign-in-form";

const browser = vi.hoisted(() => ({
  cookies: new Map<string, { value: string; options?: object }>(),
  headers: new Headers(),
}));
vi.mock("next/headers", () => ({
  headers: async () => browser.headers,
  cookies: async () => ({
    get: (name: string) => browser.cookies.get(name),
    set: (name: string, value: string, options: object) =>
      browser.cookies.set(name, { value, options }),
    delete: (name: string) => browser.cookies.delete(name),
  }),
}));
// The real redirect throws too, so nothing after it runs.
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
}));

let key: string;

beforeEach(async () => {
  browser.cookies.clear();
  browser.headers = new Headers();
  await query("delete from users");
  const user = await createUser(query, { name: "Sam", role: "agent" });
  key = (await issueKey(query, user.id)).key;
});

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

const caller = (token = "") =>
  userOf(query, new Headers({ cookie: `${SESSION_COOKIE}=${token}` }));

describe("signIn", () => {
  test("exchanges a key for a cookie, and opens the page asked for", async () => {
    await expect(
      signIn({}, form({ key: ` ${key} `, next: "/admin/tickets?a=1" })),
    ).rejects.toThrow("REDIRECT /admin/tickets?a=1");

    const cookie = browser.cookies.get(SESSION_COOKIE);
    expect(cookie?.value).not.toContain(key);
    expect(cookie?.options).toMatchObject({
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
      expires: expect.any(Date),
    });
    expect(await caller(cookie?.value)).toMatchObject({ name: "Sam" });
  });

  test("leaves out secure only on plain http", async () => {
    browser.headers = new Headers({ "x-forwarded-proto": "http" });
    await expect(signIn({}, form({ key }))).rejects.toThrow("REDIRECT /");
    expect(browser.cookies.get(SESSION_COOKIE)?.options).toMatchObject({
      secure: false,
    });
  });

  test.each(["//attacker.example", "/\\attacker.example", "https://a.example"])(
    "never leaves the site for %s",
    async (next) => {
      await expect(signIn({}, form({ key, next }))).rejects.toThrow(
        /^REDIRECT \/$/,
      );
    },
  );

  test("ends the browser's previous session", async () => {
    await expect(signIn({}, form({ key }))).rejects.toThrow("REDIRECT");
    const old = browser.cookies.get(SESSION_COOKIE)?.value;
    await expect(signIn({}, form({ key }))).rejects.toThrow("REDIRECT");

    expect(await caller(old)).toBeUndefined();
    expect(
      await caller(browser.cookies.get(SESSION_COOKIE)?.value),
    ).toBeDefined();
  });

  test.each(["", "made-up", "x".repeat(300)])(
    "refuses %j without repeating it",
    async (wrong) => {
      const state = await signIn({}, form({ key: wrong }));

      expect(state.error).toMatch(
        wrong ? /^This key doesn’t work\./ : /^Enter your key\.$/,
      );
      expect(Object.keys(state)).toEqual(["error"]);
      expect(browser.cookies.size).toBe(0);
    },
  );
});

test("signOut ends the session, not only the cookie", async () => {
  await expect(signIn({}, form({ key }))).rejects.toThrow("REDIRECT");
  const token = browser.cookies.get(SESSION_COOKIE)?.value;

  await expect(signOut()).rejects.toThrow("REDIRECT /sign-in");

  expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);
  expect(await caller(token)).toBeUndefined();
});

describe("the page", () => {
  const page = async (next?: string) =>
    (
      await renderPage(
        <SignInPage
          params={Promise.resolve({})}
          searchParams={Promise.resolve({ next })}
        />,
      )
    ).html;

  test("names the page that needs it, and remembers where to go", async () => {
    const html = await page("/admin/tickets?a=1");
    expect(html).toMatch(/to sign in to open.*>Tickets</);
    expect(html).toContain('value="/admin/tickets?a=1"');
  });

  test("shows nothing from an address that leads elsewhere", async () => {
    const html = await page("https://attacker.example/Tickets");
    expect(html).not.toContain("attacker");
    expect(html).not.toContain("to sign in to open");
  });

  test("ties the error to the field, which stays empty", () => {
    const html = renderToStaticMarkup(
      <SignInFormView state={{ error: "This key." }} action={() => {}} />,
    );
    expect(html).toMatch(/<input[^>]*type="password"[^>]*aria-invalid="true"/);
    expect(html).toMatch(/id="key-error" role="alert"[^>]*>This key\.</);
  });
});
