"use server";

import { refresh } from "next/cache";
import { z } from "zod";

import { forget, forgetAll } from "@/lib/memory";
import { visitorId } from "@/lib/visitor";

// Public: the chat remembers a browser, signed in or not. The visitor cookie
// decides whose memories a call can touch, so every write is scoped by it.

/** What a Forget button shows: failed means that nothing was forgotten. */
export type ForgetState = { failed: boolean };

/** Forgets one of the visitor's memories, then reruns the page. */
export async function forgetMemory(id: string): Promise<ForgetState> {
  // The browser can send anything as the id.
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) return { failed: true };
  return change((visitor) => forget(visitor, parsed.data));
}

/** Forgets everything about the visitor, then reruns the page. */
export async function forgetEverything(): Promise<ForgetState> {
  return change(forgetAll);
}

async function change(
  write: (visitor: string) => Promise<void>,
): Promise<ForgetState> {
  const visitor = await visitorId();
  if (!visitor) return { failed: true };

  try {
    await write(visitor);
  } catch (error) {
    // The message only: the whole error object can hold the visitor's id.
    console.error(
      "Forgetting failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    return { failed: true };
  }

  refresh();
  return { failed: false };
}
