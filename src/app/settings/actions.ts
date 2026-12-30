"use server";

import { refresh } from "next/cache";
import { z } from "zod";

import { currentUser } from "@/lib/current-user";
import { forget, forgetAll } from "@/lib/memory";
import { ownerOf, visitorId } from "@/lib/visitor";

// Public: the chat remembers the signed-in user, or else the browser. That
// owner decides whose memories a call can touch, so it scopes every write.

/** What a Forget button shows: failed means that nothing was forgotten. */
export type ForgetState = { failed: boolean };

/** Forgets one of the owner's memories, then reruns the page. */
export async function forgetMemory(id: string): Promise<ForgetState> {
  // The browser can send anything as the id.
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) return { failed: true };
  return change((owner) => forget(owner, parsed.data));
}

/** Forgets everything about the owner, then reruns the page. */
export async function forgetEverything(): Promise<ForgetState> {
  return change(forgetAll);
}

async function change(
  write: (owner: string) => Promise<void>,
): Promise<ForgetState> {
  try {
    // Inside the try: when the user can't be read, nothing is forgotten, not
    // even what the browser's cookie would open.
    const owner = ownerOf(await currentUser(), await visitorId());
    if (!owner) return { failed: true };
    await write(owner);
  } catch (error) {
    // The message only: the whole error object can hold the owner's id.
    console.error(
      "Forgetting failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    return { failed: true };
  }

  refresh();
  return { failed: false };
}
