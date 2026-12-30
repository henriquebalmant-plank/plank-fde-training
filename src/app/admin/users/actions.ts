"use server";

import { refresh } from "next/cache";
import { z } from "zod";

import {
  createUser,
  issueKey,
  listUsers,
  NewUserSchema,
  revokeKey,
} from "@/lib/auth";
import { requireUser } from "@/lib/current-user";
import { query } from "@/lib/db";

export type IssueState = {
  /** The new key. This answer is the only place that ever holds it. */
  issued?: { id: string; name: string; key: string };
  /** Each field's error messages, from the form that adds someone. */
  errors?: { name?: string[]; role?: string[] };
  /** What was typed, so the form can show it again. */
  values?: { name: string; role: string };
};

/** Adds a person or a service, with a first key. */
export async function addUser(
  _state: IssueState,
  form: FormData,
): Promise<IssueState> {
  await requireUser("admin");
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value : "";
  };
  const values = { name: text("name"), role: text("role") };
  // The form's choices are the labels, such as "Viewer".
  const parsed = NewUserSchema.safeParse({
    ...values,
    role: values.role.toLowerCase(),
  });
  if (!parsed.success) {
    return { errors: z.flattenError(parsed.error).fieldErrors, values };
  }
  const user = await createUser(query, parsed.data);
  const issued = await issueKey(query, user.id);
  refresh();
  return { issued: { ...issued, name: user.name } };
}

/** Gives someone one more key. Their other keys keep working. */
export async function newKey(
  _state: IssueState,
  form: FormData,
): Promise<IssueState> {
  await requireUser("admin");
  const users = await listUsers(query);
  const user = users.find(({ id }) => id === form.get("user"));
  // The buttons only name people on the page, so this means a forged request.
  if (!user) return {};
  const issued = await issueKey(query, user.id);
  refresh();
  return { issued: { ...issued, name: user.name } };
}

/** Stops a key, and signs out every browser that used it. */
export async function revoke(id: string): Promise<void> {
  await requireUser("admin");
  // The browser can send anything as the id.
  const parsed = z.uuid().safeParse(id);
  if (parsed.success) await revokeKey(query, parsed.data);
  refresh();
}
