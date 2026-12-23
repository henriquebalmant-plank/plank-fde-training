import type { ReactNode } from "react";

import { formatTime } from "@/app/admin/inbox/date-format";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { PromptVersion } from "@/lib/prompts";

/** A version without its text, which only the server needs. */
export type VersionRow = Pick<
  PromptVersion,
  "version" | "note" | "share" | "createdAt"
>;

const CELL = "py-3 pr-4 pl-0 align-top whitespace-normal last:pr-0";
const HEAD =
  "h-auto py-3 pr-4 pl-0 text-[13px] text-muted-foreground last:pr-0";

/** The versions, with what `traffic` gives for each in the last column. */
export function VersionsTable({
  versions,
  traffic,
}: {
  versions: readonly VersionRow[];
  traffic: (row: VersionRow) => ReactNode;
}) {
  return (
    <Table className="min-w-[600px] table-fixed text-[15px]/5.5">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead scope="col" className={`${HEAD} w-[18%]`}>
            Version
          </TableHead>
          <TableHead scope="col" className={`${HEAD} w-[44%]`}>
            What changed
          </TableHead>
          <TableHead scope="col" className={`${HEAD} w-[20%]`}>
            Added
          </TableHead>
          <TableHead scope="col" className={`${HEAD} w-[18%] text-right`}>
            Traffic
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {versions.map((row) => (
          <TableRow key={row.version} className="hover:bg-transparent">
            <TableHead scope="row" className={`${CELL} h-auto font-medium`}>
              Version {row.version}
            </TableHead>
            <TableCell className={`${CELL} wrap-anywhere`}>
              {row.note}
            </TableCell>
            <TableCell className={CELL}>
              <time dateTime={row.createdAt.toISOString()}>
                {formatTime(row.createdAt)}
              </time>
            </TableCell>
            <TableCell className={`${CELL} text-right tabular-nums`}>
              {traffic(row)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
