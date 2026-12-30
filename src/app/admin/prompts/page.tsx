import type { Metadata } from "next";
import { io } from "next/cache";
import { Suspense } from "react";

import { config } from "@/lib/config";
import { customer } from "@/lib/customer";
import { query } from "@/lib/db";
import { seedPrompt, SYSTEM, versions } from "@/lib/prompts";
import { SYSTEM_PROMPT } from "@/lib/system-prompt";

import { PromptVersions } from "./prompt-versions";

export const metadata: Metadata = {
  title: "Prompts",
  description: `The versions of ${customer.assistant}'s instructions and who gets each one.`,
};

// The heading is in the static shell. The versions are read per request, so
// the fallback shows until they stream in.
export default function PromptsPage() {
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Prompts</h1>
        <p className="mt-1 text-[15px]/5.5 text-muted-foreground">
          {customer.assistant}&apos;s instructions for the web chat,{" "}
          <span className="whitespace-nowrap">{SYSTEM}</span>. A visitor always
          gets the same version.
        </p>
      </div>
      <Suspense fallback={<Loading />}>
        <Versions />
      </Suspense>
    </div>
  );
}

async function Versions() {
  await io();
  // So version 1 shows before anyone has used the chat.
  await seedPrompt(query, SYSTEM, SYSTEM_PROMPT);
  return (
    <PromptVersions
      versions={await versions(query, SYSTEM)}
      readOnly={config.environment === "production"}
    />
  );
}

function Loading() {
  return (
    <div aria-busy="true">
      <p className="sr-only">Loading the versions…</p>
      <div className="h-30 animate-pulse rounded-[10px] bg-muted" />
    </div>
  );
}
