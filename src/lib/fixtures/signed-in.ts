// Callers for the tests: a real user with a real key, in the file's own
// in-memory database.
import type { ReactNode } from "react";
import { prerender } from "react-dom/static";

import { createUser, issueKey, type User, type UserRole } from "@/lib/auth";
import { query } from "@/lib/db";

/** The headers of a program with this role, or of a stranger. */
export async function headersOf(
  role?: UserRole,
): Promise<Record<string, string>> {
  return role ? (await caller(role)).headers : {};
}

async function caller(role: UserRole) {
  const user = await createUser(query, { name: `Sam, ${role}`, role });
  const { key } = await issueKey(query, user.id);
  return { user, headers: { authorization: `Bearer ${key}` } };
}

let current = new Headers();

/**
 * Makes the pages and actions that run next see this role, or a stranger. The
 * test file needs:
 *   vi.mock("next/headers", async () =>
 *     (await import("@/lib/fixtures/signed-in")).nextHeaders);
 */
export async function signInAs(role: UserRole): Promise<User> {
  const { user, headers } = await caller(role);
  current = new Headers(headers);
  return user;
}

export function signOut() {
  current = new Headers();
}

/** next/headers, which throws outside a request. */
export const nextHeaders = {
  headers: async () => current,
  cookies: async () => ({ get: () => undefined }),
};

/** The HTML once everything in it has loaded, and what its parts threw. */
export async function renderPage(
  page: ReactNode,
): Promise<{ html: string; errors: unknown[] }> {
  const errors: unknown[] = [];
  const { prelude } = await prerender(page, {
    onError: (error) => void errors.push(error),
  });
  return { html: await new Response(prelude).text(), errors };
}
