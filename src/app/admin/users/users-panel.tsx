"use client";

import { useActionState, useState } from "react";

import { CELL, Head, RowHead } from "@/app/admin/report-table";
import { EntityField } from "@/components/entity-field";
import { PendingButton } from "@/components/pending-button";
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

import { addUser, newKey, type IssueState } from "./actions";
import { NewKey } from "./new-key";
import { KeyRow, OUTLINE } from "./revoke-key";

export type UserRow = {
  id: string;
  name: string;
  /** Such as "Agent". */
  role: string;
  keys: { id: string; last4: string; used: string }[];
};

type Action = (form: FormData) => void;

const ROLES = [
  {
    label: "Viewer",
    can: "Reads requests, tickets and the admin console.",
  },
  {
    label: "Agent",
    can: "Also creates requests, approves documents, syncs and files tickets.",
  },
  { label: "Admin", can: "Also changes prompts and manages users." },
];

const NONE: IssueState = {};

/** Everyone with their keys, and the forms that add people and keys. */
export function UsersPanel({
  assistant,
  users,
}: {
  assistant: string;
  users: UserRow[];
}) {
  const [added, add] = useActionState(addUser, NONE);
  const [renewed, renew] = useActionState(newKey, NONE);
  // Each form keeps its last answer, so remember which keys are put away.
  const [done, setDone] = useState<string[]>([]);
  const fresh = [added.issued, renewed.issued].flatMap((issued) =>
    issued && !done.includes(issued.id) ? [issued] : [],
  );

  return (
    <>
      {fresh.map(({ id, name, key }) => (
        <NewKey
          key={id}
          assistant={assistant}
          name={name}
          value={key}
          onDone={() => setDone([...done, id])}
        />
      ))}
      <UsersList users={users} newKey={renew} />
      <AddUser state={added} action={add} />
    </>
  );
}

/** A table, and on phones a list. */
export function UsersList({
  users,
  newKey,
}: {
  users: UserRow[];
  newKey: Action;
}) {
  return (
    <>
      <div className="max-md:hidden">
        <Table
          aria-label="Users"
          className="min-w-[560px] table-fixed text-[15px]/5.5"
        >
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <Head className="w-[32%]">Name and role</Head>
              <Head className="w-[46%]">Keys</Head>
              <Head className="w-[22%] text-right">Actions</Head>
            </TableRow>
          </TableHeader>
          <TableBody>
            {users.map((user) => (
              <TableRow key={user.id} className="hover:bg-transparent">
                <RowHead>
                  {user.name}
                  <div className="text-sm/5 font-normal text-muted-foreground">
                    {user.role}
                  </div>
                </RowHead>
                <TableCell className={CELL}>
                  <Keys user={user} />
                </TableCell>
                <TableCell className={CELL}>
                  <div className="flex justify-end">
                    <NewKeyButton user={user} action={newKey} />
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <ul aria-label="Users" className="md:hidden">
        {users.map((user) => (
          <li key={user.id} className="flex flex-col gap-3 border-t py-4">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-medium wrap-anywhere">{user.name}</div>
                <div className="text-sm/5 text-muted-foreground">
                  {user.role}
                </div>
              </div>
              <NewKeyButton user={user} action={newKey} />
            </div>
            <Keys user={user} />
          </li>
        ))}
      </ul>
    </>
  );
}

function Keys({ user }: { user: UserRow }) {
  if (user.keys.length === 0) {
    return (
      <span className="text-sm text-muted-foreground">
        No key, so no way in
      </span>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {user.keys.map((key) => (
        <KeyRow key={key.id} {...key} name={user.name} />
      ))}
    </div>
  );
}

function NewKeyButton({ user, action }: { user: UserRow; action: Action }) {
  return (
    <form action={action}>
      <input type="hidden" name="user" value={user.id} />
      <PendingButton
        busy="Creating…"
        variant="outline"
        className={OUTLINE}
        aria-label={`New key for ${user.name}`}
      >
        New key
      </PendingButton>
    </form>
  );
}

function AddUser({ state, action }: { state: IssueState; action: Action }) {
  const { errors, values } = state;
  return (
    <section aria-labelledby="new" className="mt-3 flex flex-col gap-4">
      <h2 id="new" className="text-lg/6.5 font-semibold">
        Add a person or a service
      </h2>
      <form action={action} className="flex flex-col gap-4">
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <EntityField
            name="name"
            label="Name"
            kind="text"
            required
            max={100}
            value={values?.name}
            errors={errors?.name}
          />
          <EntityField
            name="role"
            label="Role"
            kind="choice"
            required
            options={ROLES.map(({ label }) => label)}
            initial="Viewer"
            value={values?.role}
            errors={errors?.role}
          />
        </div>
        <dl className="grid grid-cols-[64px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm/5">
          {ROLES.map(({ label, can }) => (
            <div key={label} className="contents">
              <dt className="font-medium">{label}</dt>
              <dd className="text-muted-foreground">{can}</dd>
            </div>
          ))}
        </dl>
        <div>
          <PendingButton
            busy="Adding…"
            className="h-11 rounded-[10px] px-4.5 text-[15px]"
          >
            Add and create a key
          </PendingButton>
        </div>
      </form>
    </section>
  );
}
