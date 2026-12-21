"use client";

import { Check, Copy } from "lucide-react";
import { isValidElement, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";

/**
 * Names for the languages whose tag is not already the name. A Map, because the
 * model writes the tag, and `__proto__` must not find anything.
 */
const LANGUAGES = new Map([
  ["bash", "Shell"],
  ["cpp", "C++"],
  ["csharp", "C#"],
  ["css", "CSS"],
  ["html", "HTML"],
  ["javascript", "JavaScript"],
  ["js", "JavaScript"],
  ["json", "JSON"],
  ["jsx", "JSX"],
  ["py", "Python"],
  ["sh", "Shell"],
  ["sql", "SQL"],
  ["ts", "TypeScript"],
  ["tsx", "TSX"],
  ["typescript", "TypeScript"],
  ["xml", "XML"],
  ["yaml", "YAML"],
  ["yml", "YAML"],
]);

/** The language in the `language-*` class Markdown puts on the `code` child. */
function languageOf(children: React.ReactNode): string {
  if (!isValidElement<{ className?: string }>(children)) return "Code";
  const tag = /(?:^|\s)language-(\S+)/.exec(
    children.props.className ?? "",
  )?.[1];
  if (!tag) return "Code";
  return (
    LANGUAGES.get(tag.toLowerCase()) ?? tag[0].toUpperCase() + tag.slice(1)
  );
}

/** A `pre` under a bar with its language and a button that copies the code. */
export function CodeBlock({ children }: { children?: React.ReactNode }) {
  const pre = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      // textContent is the code alone, without the highlighting markup.
      await navigator.clipboard.writeText(pre.current?.textContent ?? "");
      setCopied(true);
    } catch {
      // The browser refused clipboard access; the button keeps saying Copy.
    }
  }

  return (
    <div className="not-prose my-5 overflow-hidden rounded-[10px] border text-[13px]">
      <div className="flex items-center justify-between border-b bg-sidebar pl-3.5 text-muted-foreground">
        <span>{languageOf(children)}</span>
        <Button
          variant="ghost"
          onClick={copy}
          className="h-11 rounded-none px-3.5 text-[13px] text-foreground focus-visible:ring-inset"
        >
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
        </Button>
      </div>
      <pre
        ref={pre}
        className="overflow-x-auto p-3.5 font-mono leading-[1.7] text-foreground"
      >
        {children}
      </pre>
    </div>
  );
}
