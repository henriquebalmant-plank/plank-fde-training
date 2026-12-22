"use client";

import { LoaderCircle } from "lucide-react";
import type { ComponentProps } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";

type PendingButtonProps = ComponentProps<typeof Button> & {
  /** What the button says while the form's action runs. */
  busy: string;
};

/**
 * A button of the form around it, which it submits by default. While the
 * form's action runs, the button is disabled, with a spinner and `busy`.
 */
export function PendingButton({
  busy,
  children,
  type = "submit",
  disabled,
  ...props
}: PendingButtonProps) {
  const { pending } = useFormStatus();
  return (
    <Button type={type} disabled={pending || disabled} {...props}>
      {pending ? (
        <>
          <LoaderCircle
            aria-hidden
            data-icon="inline-start"
            className="motion-safe:animate-spin"
          />
          {busy}
        </>
      ) : (
        children
      )}
    </Button>
  );
}
