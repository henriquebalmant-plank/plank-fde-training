// Drives the Chrome installed on this machine; calls no paid API.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Browser, chromeBrowser, VIEWPORT } from "./browser-agent";

const listen = (server: Server) =>
  new Promise<string>((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve(`127.0.0.1:${(server.address() as AddressInfo).port}`),
    ),
  );

describe("chromeBrowser", () => {
  // What the private server was asked for. Blocked requests never arrive.
  const reached: string[] = [];
  const secret = createServer((req, res) => {
    reached.push(req.url ?? "");
    res.end("secret");
  });
  secret.on("upgrade", (req, socket) => {
    reached.push(req.url ?? "");
    socket.destroy();
  });
  let secretHost: string;

  // The start site, whose pages try to reach the private server.
  const portal = createServer((req, res) => {
    if (req.url === "/redirect") {
      res.writeHead(302, { location: `http://${secretHost}/redirect` }).end();
      return;
    }
    const pages: Record<string, string> = {
      "/image": `<img src="/redirect"><img src="http://${secretHost}/image">`,
      "/socket": `<script>new WebSocket("ws://${secretHost}/socket")</script>`,
      "/popup": `<body onclick="open('http://${secretHost}/popup')" style="height:700px">`,
      "/form": `<script>alert("hello")</script><form action="/done"><input name="q" autofocus></form>`,
    };
    res.setHeader("content-type", "text/html");
    res.end(pages[req.url ?? ""] ?? "ok");
  });
  let portalSite: string;
  let browser: Browser;

  beforeAll(async () => {
    secretHost = await listen(secret);
    portalSite = `http://${await listen(portal)}`;
    browser = await chromeBrowser(portalSite);
  });
  beforeEach(() => {
    reached.length = 0;
  });
  afterAll(async () => {
    await browser?.close();
    secret.close();
    portal.close();
  });

  it("blocks a request to 127.0.0.1", async () => {
    const error = await browser.goto(`http://${secretHost}/`).then(
      () => null,
      (e: Error) => e,
    );
    console.log("goto 127.0.0.1:", error?.message.split("\n")[0]);
    // The error Chrome gives when the route aborts a request.
    expect(error?.message).toContain("ERR_BLOCKED_BY_CLIENT");
    expect(reached).toEqual([]);
  });

  it("blocks redirects, images, WebSockets and popups to 127.0.0.1", async () => {
    await expect(browser.goto(`${portalSite}/redirect`)).rejects.toThrow();
    for (const path of ["/image", "/socket", "/popup"]) {
      await browser.goto(portalSite + path);
      await browser.click(200, 200);
      await browser.wait(500);
    }
    console.log("requests that reached the private server:", reached);
    expect(reached).toEqual([]);
  });

  it("dismisses dialogs, types, and takes a PNG of the viewport", async () => {
    await browser.goto(`${portalSite}/form`);
    await browser.type("INV-1");
    await browser.press("Enter");
    await browser.wait(500);
    expect(browser.url()).toBe(`${portalSite}/done?q=INV-1`);
    const png = Buffer.from(await browser.screenshot());
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(VIEWPORT.width);
    expect(png.readUInt32BE(20)).toBe(VIEWPORT.height);
  });

  it("opens a file start, but no other file", async () => {
    const folder = await mkdtemp(join(tmpdir(), "browser-agent-"));
    const start = pathToFileURL(join(folder, "start.html")).href;
    const other = pathToFileURL(join(folder, "other.html")).href;
    await writeFile(join(folder, "start.html"), "start");
    await writeFile(join(folder, "other.html"), "other");
    const files = await chromeBrowser(start);
    try {
      await files.goto(start);
      expect(files.url()).toBe(start);
      await expect(files.goto(other)).rejects.toThrow("ERR_BLOCKED_BY_CLIENT");
    } finally {
      await files.close();
      await rm(folder, { recursive: true });
    }
  });
});
