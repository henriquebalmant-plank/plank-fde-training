// The knowledge base's sections: the folders in content/knowledge/. Apart from
// knowledge.ts, which reads the disk, so Client Components can load this file.
export const SECTIONS = ["policies", "manuals", "it", "faq", "people"] as const;
export type Section = (typeof SECTIONS)[number];
