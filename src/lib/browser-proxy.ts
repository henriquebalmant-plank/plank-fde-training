// The proxy chromeBrowser sends Chrome through. Playwright's route sees only
// the first address of a redirect chain and no WebSockets; every connection
// goes through a proxy. The terminal loads it as plain Node, so it imports
// neither `server-only` nor `@/lib/config`.
import { createServer, request as httpRequest } from "node:http";
import { type AddressInfo, connect, type LookupFunction } from "node:net";
import { guardedLookup } from "./tools/web";

/**
 * Starts a proxy on this machine that connects only where `allowed` says. A
 * host name is checked as it connects, so one that resolves to a private
 * address is refused; only the start site may be private.
 */
export async function boundedProxy(
  start: string,
  allowed: (request: string) => boolean,
  lookup: LookupFunction = guardedLookup(),
): Promise<{ address: string; close(): void }> {
  const home = new URL(start).origin;
  const lookupFor = (url: URL) => (url.origin === home ? undefined : lookup);

  // Plain http arrives as a request for a full address. A refusal closes the
  // connection, so the load fails rather than showing an error page.
  const server = createServer((incoming, outgoing) => {
    const address = incoming.url ?? "";
    if (!address.startsWith("http://") || !allowed(address)) {
      incoming.socket.destroy();
      return;
    }
    const url = new URL(address);
    const headers = { ...incoming.headers };
    delete headers["proxy-connection"];
    const upstream = httpRequest(
      url,
      // No agent: a pooled connection would skip the lookup.
      {
        method: incoming.method,
        headers,
        lookup: lookupFor(url),
        agent: false,
      },
      (response) => {
        outgoing.writeHead(response.statusCode ?? 502, response.rawHeaders);
        response.on("error", () => outgoing.destroy());
        response.pipe(outgoing);
      },
    );
    upstream.on("error", () => outgoing.destroy());
    outgoing.on("close", () => upstream.destroy());
    incoming.pipe(upstream);
  });

  // https and WebSockets ask for a tunnel to host:port, without a scheme.
  server.on("connect", (incoming, client, head) => {
    client.on("error", () => client.destroy());
    const target = ["https", "http"]
      .map((scheme) => `${scheme}://${incoming.url}`)
      .find(allowed);
    if (!target) {
      client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    const url = new URL(target);
    const upstream = connect({
      host: url.hostname.replace(/^\[|\]$/g, ""),
      port: Number(url.port) || (url.protocol === "https:" ? 443 : 80),
      lookup: lookupFor(url),
    });
    upstream.on("connect", () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on("error", () => client.destroy());
    upstream.on("close", () => client.destroy());
    client.on("close", () => upstream.destroy());
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}
