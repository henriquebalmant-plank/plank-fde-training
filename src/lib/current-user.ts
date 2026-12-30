import "server-only";

import { io } from "next/cache";
import { headers } from "next/headers";
import { forbidden, redirect, unstable_rethrow } from "next/navigation";
import { cache } from "react";

import { signedIn, userOf, type SignedIn, type User } from "@/lib/auth";
import { query } from "@/lib/db";
import { PATH_HEADER, signInPath } from "@/lib/next-path";
import { permits, type Role } from "@/lib/roles";

// The check that counts. Every page's data, every Server Action and every route
// calls requireUser or authorized first, or is on the public list in
// access.test.ts. Proxy only looks for a cookie.

/** The signed-in caller of this request. One lookup per render. */
export const currentSession = cache(async (): Promise<SignedIn | undefined> => {
  const sent = await headers();
  // A prefetch can know the headers too, but never the answer to a query.
  await io();
  return signedIn(query, sent);
});

export async function currentUser(): Promise<User | undefined> {
  return (await currentSession())?.user;
}

/**
 * The role to choose links by, never to protect anything with: when the
 * database is down it is "public", so that the public pages still open.
 */
export async function shownRole(): Promise<Role> {
  try {
    return (await currentUser())?.role ?? "public";
  } catch (error) {
    unstable_rethrow(error);
    console.error(
      "Reading the role for the links failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    return "public";
  }
}

/**
 * The user, for a page's data and for a Server Action. Without one it goes to
 * /sign-in, which comes back to this page, and with too low a role it shows
 * forbidden.tsx. Both throw, so nothing after it runs.
 */
export async function requireUser(needed: Role): Promise<User> {
  const user = await currentUser();
  if (!user) redirect(signInPath((await headers()).get(PATH_HEADER)));
  if (!permits(user.role, needed)) forbidden();
  return user;
}

/** The user, for a route, or the 401 or 403 to answer with. */
export async function authorized(
  request: Request,
  needed: Role,
): Promise<{ user: User } | { response: Response }> {
  const user = await userOf(query, request.headers);
  if (!user) {
    return {
      response: Response.json(
        { error: "Sign in, or send a key as a bearer token." },
        { status: 401, headers: { "WWW-Authenticate": "Bearer" } },
      ),
    };
  }
  if (!permits(user.role, needed)) {
    return {
      response: Response.json(
        { error: `This needs the role ${needed}.` },
        { status: 403 },
      ),
    };
  }
  return { user };
}
