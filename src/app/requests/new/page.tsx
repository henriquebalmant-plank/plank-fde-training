import type { Metadata } from "next";

import { RequestForm } from "./request-form";

export const metadata: Metadata = {
  title: "New request",
  description: "Ask another team for help with a new work request.",
};

// The page itself is static; only the form below is a Client Component.
export default function NewRequestPage() {
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-10 sm:px-6">
      <h1 className="text-2xl font-semibold tracking-tight">New request</h1>
      <p className="mt-2 text-muted-foreground">
        Tell us what you need and which team should pick it up.
      </p>
      <RequestForm />
    </main>
  );
}
