import {
  createServer,
  type IncomingHttpHeaders,
  request,
  type Server,
} from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bounds } from "./browser-agent";
import { boundedProxy } from "./browser-proxy";
import { guardedLookup } from "./web";

const port = (server: Server) => (server.address() as AddressInfo).port;

describe("boundedProxy", () => {
  const seen: { headers: IncomingHttpHeaders; body: string }[] = [];
  let site: Server;
  let start: string;
  let proxy: Awaited<ReturnType<typeof boundedProxy>>;

  beforeEach(async () => {
    seen.length = 0;
    site = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        seen.push({ headers: req.headers, body });
        res.statusCode = req.method === "POST" ? 201 : 200;
        res.end("the start site");
      });
    });
    await new Promise<void>((done) => site.listen(0, "127.0.0.1", done));
    start = `http://127.0.0.1:${port(site)}/`;
    // Every name resolves to this machine, as a hostile DNS server could say.
    const lookup = guardedLookup((_host, _options, callback) =>
      callback(null, [{ address: "127.0.0.1", family: 4 }]),
    );
    proxy = await boundedProxy(start, bounds(start), lookup);
  });
  afterEach(() => {
    proxy.close();
    site.close();
    site.closeAllConnections();
  });

  const get = (address: string) =>
    new Promise<string>((resolve, reject) => {
      request(proxy.address, { path: address, agent: false }, (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => resolve(body));
      })
        .on("error", reject)
        .end();
    });

  const post = (address: string, body: string) =>
    new Promise<number | undefined>((resolve, reject) => {
      request(
        proxy.address,
        {
          method: "POST",
          path: address,
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            "content-length": Buffer.byteLength(body),
            "proxy-connection": "keep-alive",
          },
          agent: false,
        },
        (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode));
        },
      )
        .on("error", reject)
        .end(body);
    });

  const tunnel = (target: string) =>
    new Promise<number | undefined>((resolve, reject) => {
      request(proxy.address, { method: "CONNECT", path: target, agent: false })
        .on("connect", (res, socket) => {
          socket.destroy();
          resolve(res.statusCode);
        })
        .on("error", reject)
        .end();
    });

  it("connects to the start site, even a private one", async () => {
    expect(await get(start)).toBe("the start site");
    expect(await tunnel(`127.0.0.1:${port(site)}`)).toBe(200);
  });

  it("forwards a post with its body and status", async () => {
    expect(await post(start, "name=Ada&plan=team")).toBe(201);
    expect(seen.map(({ body }) => body)).toEqual(["name=Ada&plan=team"]);
  });

  it("doesn't pass proxy-connection on", async () => {
    await post(start, "name=Ada");
    expect(seen).toHaveLength(1);
    expect(seen[0].headers).not.toHaveProperty("proxy-connection");
  });

  it("refuses private addresses and names that resolve to one", async () => {
    const p = port(site);
    await expect(get(`http://localhost:${p}/`)).rejects.toThrow();
    await expect(get(`http://portal.example.com:${p}/`)).rejects.toThrow();
    await expect(tunnel(`portal.example.com:${p}`)).rejects.toThrow();
    expect(await tunnel(`localhost:${p}`)).toBe(403);
    expect(seen).toEqual([]);
  });
});
