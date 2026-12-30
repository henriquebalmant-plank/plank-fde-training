import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";

import { FileUpload } from "@/components/file-upload";
import { requireUser } from "@/lib/current-user";
import { customer } from "@/lib/customer";
import { MAX_DOCUMENT_BYTES } from "@/lib/document-model";
import { listInbox } from "@/lib/inbox";
import { MAX_BATCH_FILES } from "@/lib/inbox-model";
import { listNotifications } from "@/lib/notify";
import { permits } from "@/lib/roles";

import { uploadDocuments } from "./actions";
import { AutoRefresh } from "./auto-refresh";
import { InboxTable } from "./inbox-table";
import { OutboxList } from "./outbox-list";
import { RunReminders } from "./run-reminders";
import { stillMoving } from "./still-moving";

export const metadata: Metadata = {
  title: "Inbox",
  description: `The documents ${customer.assistant} is reading, and those that need a check.`,
};

// The headings are in the static shell. The rows are read per request (both
// lists await io()), and the buttons wait for the role, so the fallbacks show
// until they stream in.
export default function InboxPage() {
  return (
    <div className="flex flex-col gap-10">
      <section aria-labelledby="inbox" className="flex flex-col gap-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 id="inbox" className="text-2xl font-semibold tracking-tight">
              Inbox
            </h1>
            <p className="mt-1 text-[15px]/5.5 text-muted-foreground">
              PDFs and images, up to {MAX_BATCH_FILES} at a time and 4&nbsp;MB
              in all.
            </p>
          </div>
          <Suspense fallback={null}>
            <ForAgents>
              <FileUpload
                action={uploadDocuments}
                name="documents"
                accept=".pdf,image/png,image/jpeg,image/webp"
                label="Upload documents"
                busy="Uploading…"
                multiple
                maxFiles={MAX_BATCH_FILES}
                maxBytes={MAX_DOCUMENT_BYTES}
              />
            </ForAgents>
          </Suspense>
        </div>
        <Suspense fallback={<Loading label="Loading documents…" />}>
          <Documents />
        </Suspense>
      </section>

      <section aria-labelledby="outbox" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="outbox" className="text-lg/6.5 font-semibold">
              Outbox
            </h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              Reminders run every day at 09:00 UTC.
            </p>
          </div>
          <Suspense fallback={null}>
            <ForAgents>
              <RunReminders />
            </ForAgents>
          </Suspense>
        </div>
        <Suspense fallback={<Loading label="Loading the outbox…" />}>
          <Outbox />
        </Suspense>
      </section>
    </div>
  );
}

/** Controls that a viewer doesn't get. Their actions check again. */
async function ForAgents({ children }: { children: ReactNode }) {
  const { role } = await requireUser("viewer");
  return permits(role, "agent") ? children : null;
}

async function Documents() {
  const { role } = await requireUser("viewer");
  const items = await listInbox();
  return (
    <>
      <InboxTable items={items} canReview={permits(role, "agent")} />
      <AutoRefresh active={stillMoving(items)} />
    </>
  );
}

async function Outbox() {
  await requireUser("viewer");
  return <OutboxList notifications={await listNotifications()} />;
}

function Loading({ label }: { label: string }) {
  return (
    <div aria-busy="true">
      <p className="sr-only">{label}</p>
      <div className="h-30 animate-pulse rounded-[10px] bg-muted" />
    </div>
  );
}
