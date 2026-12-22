import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bounds } from "./browser-agent";
import { boundedProxy } from "./browser-proxy";
import { guardedLookup } from "./tools/web";

const port = (server: Server) => (server.address() as AddressInfo).port;

describe("boundedProxy", () => {
  const seen: string[] = [];
  const site = createServer((req, res) => {
    seen.push(req.headers.host ?? "");
    res.end("the start site");
  });
  let start: string;
  let proxy: Awaited<ReturnType<typeof boundedProxy>>;

  beforeAll(async () => {
    await new Promise<void>((done) => site.listen(0, "127.0.0.1", done));
    start = `http://127.0.0.1:${port(site)}/`;
    // Every name resolves to this machine, as a hostile DNS server could say.
    const lookup = guardedLookup((_host, _options, callback) =>
      callback(null, [{ address: "127.0.0.1", family: 4 }]),
    );
    proxy = await boundedProxy(start, bounds(start), lookup);
  });
  afterAll(() => {
    proxy.close();
    site.close();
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

  it("refuses private addresses and names that resolve to one", async () => {
    seen.length = 0;
    const p = port(site);
    await expect(get(`http://localhost:${p}/`)).rejects.toThrow();
    await expect(get(`http://portal.example.com:${p}/`)).rejects.toThrow();
    await expect(tunnel(`portal.example.com:${p}`)).rejects.toThrow();
    expect(await tunnel(`localhost:${p}`)).toBe(403);
    expect(seen).toEqual([]);
  });
});
