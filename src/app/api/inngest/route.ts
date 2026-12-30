import { serve } from "inngest/next";

import { inngest } from "@/inngest/client";
import { documentApproval } from "@/inngest/document-approval";
import { reminders } from "@/inngest/reminders";
import { syncTickets } from "@/inngest/sync-tickets";
import { watch } from "@/inngest/watch";

/**
 * Where Inngest finds the workflows and runs their steps. The handlers are the
 * SDK's. With a signing key they refuse a call that Inngest didn't sign.
 */
export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [documentApproval, reminders, watch, syncTickets],
});
