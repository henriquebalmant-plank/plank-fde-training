import type { Spec } from "@json-render/core";

// A text stream carries no error events, so a page cut off halfway looks the
// same as a finished one. /api/generate ends a complete reply with this patch,
// and the generator takes a page without it as failed. No parent lists the
// element, so it is never drawn.

const END_KEY = "__end";

/** The last line of a complete reply. */
export const PAGE_END = JSON.stringify({
  op: "add",
  path: `/elements/${END_KEY}`,
  value: { type: "End", props: {}, children: [] },
});

/** The page without the end mark, or null when the reply never got there. */
export function completePage(spec: Spec): Spec | null {
  if (!Object.hasOwn(spec.elements, END_KEY)) return null;
  const elements = { ...spec.elements };
  delete elements[END_KEY];
  return { ...spec, elements };
}
