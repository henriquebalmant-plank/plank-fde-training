"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { endSession, SESSION_COOKIE, startSession } from "@/lib/auth";
import { query } from "@/lib/db";
import { safeNext } from "@/lib/next-path";

// Public: this is how a caller stops being a stranger. A key is 256 random
// bits, so trying keys gets nobody in.

export type SignInState = { error?: string };

/** Far above any key, so nothing long is hashed. */
const MAX_KEY = 200;

/** Exchanges a key for a session cookie, then opens the page asked for. */
export async function signIn(
  _state: SignInState,
  form: FormData,
): Promise<SignInState> {
  const field = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value.trim() : "";
  };
  const key = field("key");
  if (key === "") return { error: "Enter your key." };

  const session =
    key.length > MAX_KEY ? undefined : await startSession(query, key);
  if (!session) {
    return {
      error:
        "This key doesn’t work. It may have been revoked. Ask an admin for a new one.",
    };
  }

  const store = await cookies();
  const old = store.get(SESSION_COOKIE)?.value;
  if (old) await endSession(query, old);
  // Next.js and Vercel set this header themselves. Only plain http, on a
  // machine of your own, does without the flag.
  const protocol = (await headers()).get("x-forwarded-proto");
  store.set(SESSION_COOKIE, session.token, {
    httpOnly: true,
    sameSite: "lax",
    secure: protocol !== "http",
    path: "/",
    expires: session.expiresAt,
  });

  // redirect throws, so nothing after it runs.
  redirect(safeNext(field("next")));
}

/** Ends this browser's session, in the database too. */
export async function signOut(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) await endSession(query, token);
  store.delete(SESSION_COOKIE);
  redirect("/sign-in");
}
