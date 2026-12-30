import type { Metadata } from "next";
import { Suspense } from "react";

import { formatChanged } from "@/app/admin/tickets/ticket-format";
import { listUsers, type UserRole } from "@/lib/auth";
import { requireUser } from "@/lib/current-user";
import { customer } from "@/lib/customer";
import { query } from "@/lib/db";

import { UsersPanel } from "./users-panel";

export const metadata: Metadata = {
  title: "Users",
  description: `Who can sign in to ${customer.assistant}, and with which keys.`,
};

const ROLE_LABELS: Record<UserRole, string> = {
  viewer: "Viewer",
  agent: "Agent",
  admin: "Admin",
};

// The heading is in the static shell. The people are read per request, for an
// admin only, so the fallback shows until they stream in.
export default function UsersPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Users and keys
        </h1>
        <p className="mt-1 text-[15px]/5.5 text-muted-foreground">
          To replace a key, give the person a new one first, then revoke the old
          one.
        </p>
      </div>
      <Suspense fallback={<Loading />}>
        <Users />
      </Suspense>
    </div>
  );
}

async function Users() {
  await requireUser("admin");
  const users = await listUsers(query);
  return (
    <UsersPanel
      assistant={customer.assistant}
      users={users.map(({ id, name, role, keys }) => ({
        id,
        name,
        role: ROLE_LABELS[role],
        keys: keys.map(({ id, last4, lastUsedAt }) => ({
          id,
          last4,
          used: lastUsedAt
            ? `Used ${formatChanged(lastUsedAt.toISOString())}`
            : "Never used",
        })),
      }))}
    />
  );
}

function Loading() {
  return (
    <div aria-busy="true">
      <p className="sr-only">Loading the users…</p>
      <div className="h-30 animate-pulse rounded-[10px] bg-muted" />
    </div>
  );
}
