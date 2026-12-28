"use client"; // Error boundaries must be Client Components.

import { useEffect } from "react";

import { Button } from "@/components/ui/button";

// Shown when a page throws while rendering, for example when the database is
// unreachable. The header and footer from the root layout stay in place.
export default function Error({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  // In production Next.js replaces the message of a server error and adds a
  // digest, which the server logs beside the real one. Show only the digest.
  const digest =
    typeof error === "object" &&
    error !== null &&
    "digest" in error &&
    typeof error.digest === "string"
      ? error.digest
      : "";

  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-4 py-16 sm:px-6">
      <p className="text-sm font-medium text-muted-foreground">Error</p>
      <div role="alert">
        <h1 className="mt-2 text-3xl font-bold tracking-tight">
          Something went wrong
        </h1>
        <p className="mt-4 max-w-xl text-base leading-7 text-muted-foreground">
          This page couldn&apos;t load. Try again, and if it keeps happening,
          check{" "}
          {/* A Route Handler, not a page: plain <a> so it is never prefetched. */}
          <a href="/api/health" className="underline hover:text-foreground">
            <code>/api/health</code>
          </a>
          .
        </p>
        {digest && (
          <p className="mt-2 text-sm text-muted-foreground">
            Reference: {digest}
          </p>
        )}
      </div>
      <div className="mt-8">
        <Button size="lg" onClick={() => retry()}>
          Try again
        </Button>
      </div>
    </main>
  );
}
