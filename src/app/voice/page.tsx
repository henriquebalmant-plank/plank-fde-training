import type { Metadata } from "next";

import { VoiceLine } from "@/components/voice-line";

export const metadata: Metadata = {
  title: "Voice",
  description: "Tell WorkBot what happened and it files the request.",
};

export default function VoicePage() {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-7 sm:px-6 sm:py-10">
      <VoiceLine />
    </main>
  );
}
