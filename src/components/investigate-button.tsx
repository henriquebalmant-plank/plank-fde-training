"use client";

import { LoaderCircle } from "lucide-react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";

/**
 * Submits the form around it. An investigation takes minutes, so while the
 * form's action runs the button is disabled and says so.
 */
export function InvestigateButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending}>
      {pending ? (
        <>
          <LoaderCircle
            aria-hidden
            data-icon="inline-start"
            className="motion-safe:animate-spin"
          />
          Investigating…
        </>
      ) : (
        "Investigate"
      )}
    </Button>
  );
}
