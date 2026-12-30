"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const BUTTON = "h-11 rounded-[10px] px-4.5 text-[15px]";

/** A key that was just made. Done, or leaving the page, is the end of it. */
export function NewKey({
  assistant,
  name,
  value,
  onDone,
}: {
  assistant: string;
  name: string;
  value: string;
  onDone: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);

  // The button that made the key can be far below. Focus brings the key into
  // view, and a screen reader reads its label.
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  async function copy() {
    input.current?.select();
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      // Not allowed, or not https. The key stays selected, to copy by hand.
      setCopied(false);
    }
  }

  return (
    <section
      aria-labelledby="new-key"
      className="flex flex-col gap-3 rounded-[10px] bg-muted p-4"
    >
      <div>
        <h2 id="new-key" className="font-semibold">
          New key for {name}
        </h2>
        <p className="mt-0.5 text-sm/5 text-[#595959] dark:text-muted-foreground">
          Copy it now. {assistant} keeps no copy and can’t show it again.
        </p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          ref={input}
          readOnly
          value={value}
          aria-label="The new key"
          className="h-11 rounded-[10px] border-[#a1a1a1] bg-background px-3 font-mono text-sm"
        />
        <Button className={BUTTON} onClick={copy}>
          {copied ? "Copied" : "Copy key"}
        </Button>
        <Button
          variant="outline"
          className={`${BUTTON} border-[#a1a1a1]`}
          onClick={onDone}
        >
          Done
        </Button>
      </div>
      <p role="status" className="sr-only">
        {copied ? "The key is copied." : ""}
      </p>
    </section>
  );
}
