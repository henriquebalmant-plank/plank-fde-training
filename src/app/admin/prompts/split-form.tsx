"use client";

import { useActionState } from "react";

import { PendingButton } from "@/components/pending-button";
import { Input } from "@/components/ui/input";

import { saveSplit, type SplitState } from "./actions";
import { VersionsTable, type VersionRow } from "./versions-table";

const INITIAL: SplitState = {};

/** The versions with a box for each one's share of the traffic. */
export function SplitForm({ versions }: { versions: readonly VersionRow[] }) {
  const [state, action, pending] = useActionState(saveSplit, INITIAL);
  // A save that worked answers with a new state that carries no error.
  const saved = !pending && state !== INITIAL && !state.error;
  return (
    <form action={action} className="flex flex-col gap-4">
      <VersionsTable
        versions={versions}
        traffic={({ version, share }) => (
          <div className="flex items-center justify-end gap-2">
            <Input
              type="number"
              min={0}
              max={100}
              name={`share-${version}`}
              defaultValue={state.values?.[version] ?? share}
              aria-label={`Traffic for version ${version}, percent`}
              aria-invalid={state.error ? true : undefined}
              aria-describedby={state.error ? "split-error" : undefined}
              className="h-11 w-21 rounded-[10px] border-[#a1a1a1] px-3 text-right md:text-[15px]"
            />
            <span>%</span>
          </div>
        )}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm">
          <p className="text-muted-foreground">
            The split must add up to 100%. To roll back, give the old version
            100%.
          </p>
          {state.error && (
            <p
              id="split-error"
              role="alert"
              className="mt-1 font-medium text-chat-danger"
            >
              {state.error}
            </p>
          )}
          {/* Always there, so screen readers announce what appears in it. */}
          <p role="status" className="font-medium">
            {saved ? "Split saved." : null}
          </p>
        </div>
        <PendingButton
          busy="Saving…"
          className="h-11 rounded-[10px] px-4.5 text-[15px]"
        >
          Save split
        </PendingButton>
      </div>
    </form>
  );
}
