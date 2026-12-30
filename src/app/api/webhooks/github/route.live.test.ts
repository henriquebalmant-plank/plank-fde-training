// Reads the real GITHUB_REPO and changes nothing there. It calls no model and
// costs nothing: pnpm test:live src/app/api/webhooks/github/route.live.test.ts
import { expect, test, vi } from "vitest";

import { config } from "@/lib/config";
import { query } from "@/lib/db";
import { githubConnect, githubEnabled, repoArgs } from "@/lib/github";
import { withMcp } from "@/lib/mcp";
import { listTickets, pullTickets } from "@/lib/tickets";
import { IssueSchema } from "@/lib/unified";
import { sign } from "@/lib/webhook-signature";

import { POST } from "./route";
import { ReceivedResponseSchema } from "./types";

const SECRET = "a-secret-for-this-test";
vi.mock("@/lib/config", async (importOriginal) => {
  const { config } = await importOriginal<typeof import("@/lib/config")>();
  const github = { ...config.github, webhookSecret: "a-secret-for-this-test" };
  return { config: { ...config, github } };
});

test.skipIf(!githubEnabled(config.github))(
  "a signed copy of a real issue replaces its row, and reconciliation mends the rest",
  async () => {
    const { github } = config;
    if (!githubEnabled(github)) return;
    const { repo } = github;
    const reconcile = () =>
      withMcp(githubConnect(github), (mcp) =>
        pullTickets(query, mcp, repo, { full: true }),
      );

    const first = await reconcile();
    console.log("first pull:", first);
    expect(first.count).toBeGreaterThan(1);
    expect(first).toMatchObject({ missed: 0, gone: 0 });
    const [newest, other] = await listTickets(query, "github");

    // The delivery, for a row that is older than the issue.
    await query(
      "update tickets set title = 'Old', updated_at = '2000-01-01' where id = $1",
      [newest.id],
    );
    const text = await withMcp(githubConnect(github), (mcp) =>
      mcp.call("issue_read", {
        ...repoArgs(repo),
        method: "get",
        issue_number: Number(newest.key),
      }),
    );
    // Bare or wrapped: the server answers clients in both ways.
    const answer = JSON.parse(text) as { issue?: unknown };
    const body = JSON.stringify({
      action: "edited",
      repository: { full_name: repo },
      issue: IssueSchema.parse(answer.issue ?? answer),
    });
    const response = await POST(
      new Request("http://localhost/api/webhooks/github", {
        method: "POST",
        headers: {
          "X-GitHub-Event": "issues",
          "X-Hub-Signature-256": sign(SECRET, body),
        },
        body,
      }),
    );
    expect(response.status).toBe(200);
    expect(ReceivedResponseSchema.parse(await response.json())).toEqual({
      id: newest.id,
      outcome: "stored",
    });
    const [again] = await listTickets(query, "github");
    expect(again).toMatchObject({ id: newest.id, title: newest.title });

    // One change that never arrived, and one row of an issue that isn't there.
    await query(
      "update tickets set title = 'Old', updated_at = '2000-01-01' where id = $1",
      [other.id],
    );
    await query(
      `insert into tickets (id, source, key, title, body, state, link, updated_at)
       values ('github#999999999', 'github', '999999999', 'Gone', '', 'open', '', '2000-01-01')`,
    );
    const found = await reconcile();
    console.log("reconciliation:", found);
    expect(found).toEqual({ count: first.count, missed: 1, gone: 1 });
    const mended = await listTickets(query, "github");
    expect(mended).toHaveLength(first.count);
    expect(mended.find(({ id }) => id === other.id)?.title).toBe(other.title);
  },
);
