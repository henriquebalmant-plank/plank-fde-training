// Times a connection to GitHub's MCP server, its tool list and a page of
// issues, then shows the error of a bad token. It only reads. Run it with:
//   node --env-file=.env.local scripts/probe-github.mjs
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const { GITHUB_TOKEN, GITHUB_REPO } = process.env;
if (!GITHUB_TOKEN || !GITHUB_REPO) {
  console.error("Set GITHUB_TOKEN and GITHUB_REPO in .env.local first.");
  process.exit(1);
}
const [owner, repo] = GITHUB_REPO.split("/");
const client = new Client({ name: "workbot-probe", version: "1.0.0" });
const connect = (to, token) =>
  to.connect(
    new StreamableHTTPClientTransport(
      new URL("https://api.githubcopilot.com/mcp/"),
      {
        requestInit: {
          headers: {
            Authorization: `Bearer ${token}`,
            "X-MCP-Toolsets": "issues",
          },
        },
      },
    ),
  );
async function timed(what, run) {
  const start = performance.now();
  const result = await run();
  const seconds = ((performance.now() - start) / 1000).toFixed(1);
  console.log(`${what}: ${seconds} s`);
  return result;
}

await timed("connect", () => connect(client, GITHUB_TOKEN));
const { tools } = await timed("list the tools", () => client.listTools());
console.log(`  ${tools.length}: ${tools.map((tool) => tool.name).join(", ")}`);
const page = await timed("a page of issues", () =>
  client.callTool({
    name: "list_issues",
    arguments: { owner, repo, perPage: 100 },
  }),
);
if (page.isError) throw new Error(page.content[0].text);
const { issues, totalCount } = JSON.parse(page.content[0].text);
console.log(`  ${issues.length} of ${totalCount}`);
for (const { number, state, title } of issues.slice(0, 5)) {
  console.log(`  #${number} ${state} ${title}`);
}
await client.close();

const refused = new Client({ name: "workbot-probe", version: "1.0.0" });
// In the format of a real one, or GitHub calls it a bad request instead.
const badToken = `github_pat_${"0".repeat(22)}_${"0".repeat(59)}`;
await connect(refused, badToken).then(
  () => console.log("a bad token: connected, which is a surprise"),
  (error) => console.log(`a bad token: ${error.name}: ${error.message}`),
);
