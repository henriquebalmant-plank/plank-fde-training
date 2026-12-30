import type { ReactNode } from "react";

import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { customer } from "@/lib/customer";
import type { StoredTicket } from "@/lib/tickets";

import { CELL, Head, RowHead, TABLE } from "../report-table";
import { formatChanged } from "./ticket-format";

/** The copied tickets, each linked to the original. */
export function TicketsTable({
  tickets,
  pulled,
  canSync,
}: {
  tickets: readonly StoredTicket[];
  /** Whether a pull has finished, so an empty copy means no issues. */
  pulled: boolean;
  /** Whether the person has the Sync now button. */
  canSync: boolean;
}) {
  if (tickets.length === 0) {
    return (
      <Note>
        {pulled
          ? "This repository has no issues."
          : canSync
            ? "No tickets yet. Press Sync now to pull them."
            : "No tickets yet. An agent can pull them."}
      </Note>
    );
  }
  return (
    <Table aria-label="Tickets" className={`${TABLE} min-w-[600px]`}>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <Head className="w-[52%]">Ticket</Head>
          <Head className="w-[14%]">State</Head>
          <Head className="w-[14%]">Assignee</Head>
          <Head className="w-1/5">Changed</Head>
        </TableRow>
      </TableHeader>
      <TableBody>
        {tickets.map((ticket) => (
          <TicketRow key={ticket.id} ticket={ticket} />
        ))}
      </TableBody>
    </Table>
  );
}

function TicketRow({ ticket }: { ticket: StoredTicket }) {
  const { key, title, state, assignee, labels, link, updatedAt } = ticket;
  const team = customer.teams.find(({ id }) => id === ticket.team);
  return (
    <TableRow className="hover:bg-transparent">
      <RowHead>
        <a
          href={link}
          className="underline underline-offset-3 hover:text-chat-accent"
        >
          {title}
        </a>
        <div className="text-[13px]/5 font-normal text-muted-foreground">
          {[`#${key}`, ...(team ? [team.label] : []), ...labels].join(" · ")}
        </div>
      </RowHead>
      <TableCell className={CELL}>
        <span className="inline-flex items-center gap-[7px]">
          <span
            aria-hidden
            className={`size-2 rounded-full ${state === "open" ? "bg-chat-accent" : "border-[1.5px] border-muted-foreground"}`}
          />
          {state === "open" ? "Open" : "Closed"}
        </span>
      </TableCell>
      <TableCell
        className={`${CELL} wrap-anywhere ${assignee ? "" : "text-muted-foreground"}`}
      >
        {assignee ?? "Nobody"}
      </TableCell>
      <TableCell className={`${CELL} tabular-nums`}>
        <time dateTime={updatedAt}>{formatChanged(updatedAt)}</time>
      </TableCell>
    </TableRow>
  );
}

/** A dashed box in place of the table. */
export function Note({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-[10px] border border-dashed border-input px-6 py-12 text-center text-[15px]/5.5 text-muted-foreground">
      {children}
    </p>
  );
}
