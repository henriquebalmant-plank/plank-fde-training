import "server-only";

import { Inngest } from "inngest";

import { config } from "@/lib/config";

const { eventKey, signingKey } = config.inngest;

/**
 * The connection to the workflow engine. Without a signing key it runs in dev
 * mode: events go to the local dev server (`pnpm inngest`) and calls to
 * /api/inngest aren't signed. INNGEST_DEV isn't used.
 */
export const inngest = new Inngest({
  id: "workbot",
  eventKey,
  signingKey,
  isDev: !signingKey,
});
