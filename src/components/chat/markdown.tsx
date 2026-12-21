import { memo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";

import { CodeBlock } from "./code-block";

const components: Components = {
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  // A link the model wrote must not replace the conversation.
  a: ({ href, title, children }) => (
    <a href={href} title={title} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ),
};

/**
 * Model output as Markdown. Raw HTML stays text, and images are dropped: the
 * browser would fetch an image's URL without a click, which can leak what is
 * in the conversation to whoever serves it. Memoized, so text that is finished
 * isn't parsed again while a later part of the same message streams.
 */
export const Markdown = memo(function Markdown({
  children,
}: {
  children: string;
}) {
  return (
    <div className="prose max-w-none text-[15px] leading-[1.65] wrap-anywhere text-foreground prose-neutral dark:prose-invert prose-headings:font-semibold prose-h1:text-xl prose-h2:text-lg prose-h3:text-base prose-code:rounded-md prose-code:bg-muted prose-code:px-1.5 prose-code:py-0.5 prose-code:text-[13px] prose-code:font-normal prose-code:before:content-none prose-code:after:content-none [&>:first-child]:mt-0 [&>:last-child]:mb-0">
      <ReactMarkdown
        rehypePlugins={[rehypeHighlight]}
        disallowedElements={["img"]}
        components={components}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
});
