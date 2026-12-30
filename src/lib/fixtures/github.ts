// For tests: GitHub's MCP server in memory, with the tools for issues that
// WorkBot uses. It answers in the real server's shapes, pages by 2 so that
// every loop over pages runs, and records the calls it gets.
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { connectMcp, type Mcp } from "../mcp";

export type FakeIssue = {
  number: number;
  title: string;
  body: string;
  state: "OPEN" | "CLOSED";
  labels: string[];
  assignees: string[];
  created_at: string;
  updated_at: string;
};

export type FakeComment = { issue: number; id: number; body: string };

const PAGE_SIZE = 2;

export function fakeGithub(repo = "acme/desk") {
  const issues: FakeIssue[] = [];
  const comments: FakeComment[] = [];
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  let clock = Date.parse("2026-12-01T09:00:00Z");

  /** The next minute on GitHub's clock, in its format, without milliseconds. */
  const tick = () => {
    clock += 60_000;
    return new Date(clock).toISOString().replace(".000", "");
  };

  const github = {
    repo,
    issues,
    comments,
    /** Every call so far, with its arguments. */
    calls,
    /** The arguments of each call to one tool. */
    callsTo: (name: string) =>
      calls.filter((call) => call.name === name).map((call) => call.args),
    /**
     * Fails the next write once: "before" makes nothing, and "after" makes it
     * but loses the answer.
     */
    failNextWrite: undefined as "before" | "after" | undefined,
    /** Answers with a bare list of comments, as the server does to some clients. */
    bareComments: false,
    /** The clock's time, to set for a test about age. */
    setClock(iso: string) {
      clock = Date.parse(iso);
    },
    /** Adds an issue, as a person would on the website. */
    add(issue: Partial<FakeIssue> & { title: string }): FakeIssue {
      const now = tick();
      const added: FakeIssue = {
        number: issues.length + 1,
        body: "",
        state: "OPEN",
        labels: [],
        assignees: [],
        created_at: now,
        updated_at: now,
        ...issue,
      };
      issues.push(added);
      return added;
    },
    /** Changes an issue, which moves its updated_at. */
    change(number: number, changes: Partial<FakeIssue>): void {
      Object.assign(find(number), { updated_at: tick(), ...changes });
    },
    /** Deletes an issue, which leaves no trace in any list. */
    remove(number: number): void {
      issues.splice(issues.indexOf(find(number)), 1);
    },
    /** A new connection to the server. Pass it where a `connect` goes. */
    async connect(): Promise<Mcp> {
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      await server().connect(serverSide);
      return connectMcp(clientSide);
    },
  };

  function find(number: number): FakeIssue {
    const issue = issues.find((i) => i.number === number);
    if (!issue) throw new Error(`Could not resolve to an issue #${number}.`);
    return issue;
  }

  /** Makes a write, or fails it as `failNextWrite` says. */
  function write<T>(make: () => T): T {
    const failure = github.failNextWrite;
    github.failNextWrite = undefined;
    if (failure === "before") throw new Error("503 Service Unavailable");
    const made = make();
    if (failure === "after") throw new Error("The connection was lost");
    return made;
  }

  function server(): McpServer {
    const mcp = new McpServer({ name: "fake-github", version: "1.0.0" });
    const target = { owner: z.string(), repo: z.string() };

    /** Registers a tool that records its calls and answers in JSON. */
    function register<S extends z.ZodRawShape>(
      name: string,
      shape: S,
      run: (args: z.output<z.ZodObject<S>>) => unknown,
    ) {
      // Not the generic shape: the SDK's types can't resolve one.
      const inputSchema: z.ZodRawShape = { ...target, ...shape };
      mcp.registerTool(
        name,
        { inputSchema },
        (raw: unknown): CallToolResult => {
          const args = raw as Record<string, unknown>;
          calls.push({ name, args });
          try {
            if (`${args.owner}/${args.repo}` !== repo) {
              throw new Error("Could not resolve to a Repository.");
            }
            const result = run(args as z.output<z.ZodObject<S>>);
            return {
              content: [{ type: "text", text: JSON.stringify(result) }],
            };
          } catch (error) {
            const text = error instanceof Error ? error.message : String(error);
            return { isError: true, content: [{ type: "text", text }] };
          }
        },
      );
    }

    register(
      "list_issues",
      {
        orderBy: z.enum(["CREATED_AT", "UPDATED_AT", "COMMENTS"]).optional(),
        direction: z.enum(["ASC", "DESC"]).optional(),
        since: z.string().optional(),
        perPage: z.number().max(100).optional(),
        after: z.string().optional(),
        state: z.enum(["OPEN", "CLOSED"]).optional(),
        fields: z.array(z.string()).optional(),
      },
      ({ orderBy, direction, since, perPage = 30, after, state, fields }) => {
        const by = orderBy === "UPDATED_AT" ? "updated_at" : "created_at";
        const sign = direction === "ASC" ? 1 : -1;
        const found = issues
          // `since` compares updated_at, and includes that very time.
          .filter((i) => !state || i.state === state)
          .filter(
            (i) => !since || Date.parse(i.updated_at) >= Date.parse(since),
          )
          .sort((a, b) => sign * a[by].localeCompare(b[by]));
        const start = after ? Number(after) : 0;
        const end = start + Math.min(perPage, PAGE_SIZE);
        return {
          issues: found.slice(start, end).map((issue) =>
            Object.fromEntries(
              Object.entries(issue).filter(
                ([key, value]) =>
                  (!fields || fields.includes(key)) &&
                  // The real server leaves out an empty body or label list.
                  !(key === "body" && value === "") &&
                  !(key === "labels" && issue.labels.length === 0),
              ),
            ),
          ),
          pageInfo: {
            hasNextPage: end < found.length,
            hasPreviousPage: start > 0,
            endCursor: String(end),
          },
          totalCount: found.length,
        };
      },
    );

    register(
      "issue_write",
      {
        method: z.enum(["create", "update"]),
        issue_number: z.number().optional(),
        title: z.string().optional(),
        body: z.string().optional(),
        labels: z.array(z.string()).optional(),
        state: z.enum(["open", "closed"]).optional(),
        state_reason: z.string().optional(),
      },
      ({ method, issue_number, title, body, labels, state }) =>
        write(() => {
          let issue: FakeIssue;
          if (method === "create") {
            if (!title) throw new Error("missing required parameter: title");
            issue = github.add({
              title,
              body: body ?? "",
              labels: labels ?? [],
            });
          } else {
            issue = find(issue_number ?? 0);
            github.change(issue.number, {
              ...(title !== undefined && { title }),
              ...(body !== undefined && { body }),
              ...(labels && { labels }),
              ...(state && { state: state === "closed" ? "CLOSED" : "OPEN" }),
            });
          }
          return {
            id: String(9000 + issue.number),
            url: `https://github.com/${repo}/issues/${issue.number}`,
          };
        }),
    );

    register(
      "add_issue_comment",
      { issue_number: z.number(), body: z.string() },
      ({ issue_number, body }) =>
        write(() => {
          github.change(issue_number, {});
          const comment = {
            issue: issue_number,
            id: 7000 + comments.length + 1,
            body,
          };
          comments.push(comment);
          return { id: String(comment.id), url: commentUrl(comment) };
        }),
    );

    register(
      "issue_read",
      {
        method: z.enum(["get", "get_comments"]),
        issue_number: z.number(),
        page: z.number().optional(),
        perPage: z.number().max(100).optional(),
      },
      ({ method, issue_number, page = 1, perPage = 30 }) => {
        const issue = find(issue_number);
        if (method === "get") return issue;
        const size = Math.min(perPage, PAGE_SIZE);
        const found = comments
          .filter((c) => c.issue === issue_number)
          .slice((page - 1) * size, page * size)
          .map((c) => ({ id: c.id, body: c.body, html_url: commentUrl(c) }));
        return github.bareComments ? found : { comments: found, method };
      },
    );

    return mcp;
  }

  const commentUrl = (c: FakeComment) =>
    `https://github.com/${repo}/issues/${c.issue}#issuecomment-${c.id}`;

  return github;
}
