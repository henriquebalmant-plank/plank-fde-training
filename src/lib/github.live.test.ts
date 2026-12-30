// Files, comments on and closes one issue in the real GITHUB_REPO. It calls no
// model and costs nothing: pnpm test:live src/lib/github.live.test.ts
// The repository can be public, so everything it writes is invented.
import { expect, test } from "vitest";
import { z } from "zod";

import { query } from "@/lib/db";

import { githubConnect, githubEnabled, githubTools, repoArgs } from "./github";
import { withMcp, type Mcp } from "./mcp";
import { actingAs } from "./fixtures/acting";
import { runTool } from "./tools";

const github = {
  token: process.env.GITHUB_TOKEN,
  repo: process.env.GITHUB_REPO,
};

test.skipIf(!githubEnabled(github))(
  "files once, comments once, and closes its issue",
  async () => {
    if (!githubEnabled(github)) return;
    const { repo } = github;
    const connect = githubConnect(github);
    const tools = actingAs("agent", githubTools({ connect, repo, db: query }));
    const run = async (name: string, input: Record<string, unknown>) => {
      const answer = await runTool(tools, name, input);
      console.log(`${name}: ${answer.result}`);
      return answer;
    };
    const IssueSchema = z.object({ body: z.string(), state: z.string() });
    const read = async (mcp: Mcp, number: number) => {
      const text = await mcp.call("issue_read", {
        ...repoArgs(repo),
        method: "get",
        issue_number: number,
      });
      // Bare or wrapped: the server answers clients in both ways.
      const answer = JSON.parse(text) as { issue?: unknown };
      return IssueSchema.parse(answer.issue ?? answer);
    };

    const key = `LIVE-${Date.now()}`;
    const ticket = {
      title: "Live test: light out in bay 4",
      body: "An invented ticket from WorkBot's live test, which closes it.",
      key,
    };
    let number: number | undefined;
    try {
      const first = await run("file_ticket", ticket);
      number = Number(/ticket #(\d+)/.exec(first.result)?.[1]) || undefined;
      expect(first.result).toMatch(/^Made the filing: ticket #\d+, https:/);

      const repeat = await run("file_ticket", ticket);
      expect(repeat.result).toMatch(/^Nothing new was made/);
      expect(repeat.result).toContain(`ticket #${number},`);

      const comment = { number, text: "An invented comment.", key };
      const added = await run("comment_on_ticket", comment);
      expect(added.result).toMatch(/^Made the comment: .*#issuecomment-\d+$/);
      const again = await run("comment_on_ticket", comment);
      expect(again.result).toMatch(/^Nothing new was made/);

      // As after a crash: the real server has to find both by their last line.
      await query(
        `update filings set number = null, link = null,
           claimed_at = now() - interval '6 minutes'`,
      );
      const found = await run("file_ticket", ticket);
      expect(found.result).toBe(repeat.result);
      const foundComment = await run("comment_on_ticket", comment);
      expect(foundComment.result).toBe(again.result);

      const missing = {
        ...comment,
        number: 999_999_999,
        key: `${key}-missing`,
      };
      expect((await run("comment_on_ticket", missing)).failed).toBe(true);
      expect(
        await query("select key from filings where key = $1", [missing.key]),
      ).toEqual([]);
    } finally {
      // Also after a failure: no product tool can close it.
      if (number !== undefined) {
        const issue_number = number;
        const closed = await withMcp(connect, async (mcp) => {
          await mcp.call("issue_write", {
            ...repoArgs(repo),
            method: "update",
            issue_number,
            state: "closed",
            state_reason: "completed",
          });
          return read(mcp, issue_number);
        });
        expect(closed.state.toLowerCase()).toBe("closed");
        expect(closed.body.split("\n").at(-1)).toBe(
          `Filed by WorkBot (${key}).`,
        );
      }
    }
  },
);
