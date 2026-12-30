// Every policy of each knowledge base (a folder in content/), by file name. src/proxy.ts imports this
// list to answer a real 404 for any other /policies/<slug>: Proxy runs before
// the page and must not read the filesystem or shared state. A test checks
// that this list matches the files, so a new policy must be added here too.
export const POLICY_SLUGS: Record<string, readonly string[]> = {
  knowledge: [
    "equipment",
    "expenses",
    "leave",
    "onboarding",
    "procurement",
    "refunds",
    "remote-work",
    "security",
    "travel",
  ],
  "knowledge-harbor-dental": [
    "expenses",
    "infection-control",
    "leave",
    "refunds",
    "security",
  ],
};
