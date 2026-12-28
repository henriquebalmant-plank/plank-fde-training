import type { ReactNode } from "react";

import { TableCell, TableHead } from "@/components/ui/table";

// The sections and tables of the admin reports: /admin/traces and /admin/evals.

export const CELL = "py-3 pr-4 pl-0 align-top whitespace-normal last:pr-0";
const HEAD =
  "h-auto py-3 pr-4 pl-0 text-[13px] text-muted-foreground last:pr-0";
export const NUMBER = "text-right tabular-nums";
export const TABLE = "table-fixed text-[15px]/5.5";

export function Section({
  id,
  title,
  note,
  children,
}: {
  id: string;
  title: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div>
        <h2 id={id} className="text-lg/6.5 font-semibold">
          {title}
        </h2>
        {note && <p className="mt-0.5 text-sm text-muted-foreground">{note}</p>}
      </div>
      {children}
    </section>
  );
}

export function Head({
  className,
  children,
}: {
  className: string;
  children: ReactNode;
}) {
  return (
    <TableHead scope="col" className={`${HEAD} ${className}`}>
      {children}
    </TableHead>
  );
}

export function RowHead({ children }: { children: ReactNode }) {
  return (
    <TableHead
      scope="row"
      className={`${CELL} h-auto font-medium wrap-anywhere`}
    >
      {children}
    </TableHead>
  );
}

export function NumberCell({ children }: { children: ReactNode }) {
  return <TableCell className={`${CELL} ${NUMBER}`}>{children}</TableCell>;
}
