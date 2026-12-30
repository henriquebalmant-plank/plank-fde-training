// Who may do what, in one order: each role can do what the roles before it can.
// This file imports nothing, so a Client Component and the terminal scripts
// (cli/) can load it too. It only compares roles: who has one comes from the
// signed-in request.
export const ROLES = ["public", "viewer", "agent", "admin"] as const;
export type Role = (typeof ROLES)[number];

/** Whether `role` can do what needs `needed`. */
export function permits(role: Role, needed: Role): boolean {
  return ROLES.indexOf(role) >= ROLES.indexOf(needed);
}

/** Who is acting. */
export type Actor = {
  role: Role;
  /** The user's id. Nobody signed in, or a script, has none. */
  user?: string;
};
