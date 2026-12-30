import { Suspense } from "react";
import type { Metadata } from "next";

import { FileUpload } from "@/components/file-upload";
import { Track } from "@/lib/analytics";
import { requireUser } from "@/lib/current-user";
import { customer } from "@/lib/customer";
import { MAX_DOCUMENT_BYTES } from "@/lib/document-model";

import { submitDocument } from "./actions";
import { RequestForm } from "./request-form";

export const metadata: Metadata = {
  title: "New request",
  description: "Ask another team for help with a new work request.",
};

/** Seconds the page's actions may take: a document is read in two steps. */
export const maxDuration = 120;

// The headings are in the static shell. The upload and the form wait for the
// role, behind Suspense, and so does Track, which reads the visitor cookie.
export default function NewRequestPage() {
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-10 sm:px-6">
      <h1 className="text-2xl font-semibold tracking-tight">New request</h1>
      <p className="mt-2 text-muted-foreground">
        Tell us what you need and which team should pick it up.
      </p>
      <Suspense
        fallback={
          <p className="mt-6 text-muted-foreground">Loading the form…</p>
        }
      >
        <Intake />
      </Suspense>
    </main>
  );
}

async function Intake() {
  await requireUser("agent");
  return (
    <>
      <section
        aria-label="File it from a document"
        className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border px-5 py-4"
      >
        <p className="flex-[1_1_220px] text-sm text-muted-foreground">
          {customer.assistant} reads an invoice, email, letter or job posting
          and files the request. PDF or image, up to 4&nbsp;MB.
        </p>
        <FileUpload
          action={submitDocument}
          name="document"
          accept=".pdf,image/png,image/jpeg,image/webp"
          label="File it from a document"
          busy="Reading the document…"
          maxBytes={MAX_DOCUMENT_BYTES}
          variant="outline"
        />
      </section>
      <RequestForm
        teams={customer.teams.map(({ id, label }) => ({ id, label }))}
      />
      <Suspense fallback={null}>
        <Track event="request_form_viewed" />
      </Suspense>
    </>
  );
}
