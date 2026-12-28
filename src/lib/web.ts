// Reads public web pages, and refuses private addresses. Loaded by terminal
// scripts as plain Node, so it imports neither `server-only` nor
// `@/lib/config`; fetch and the DNS resolver come in as options so tests can
// pass fakes.
import { lookup as lookupCallback, type LookupAddress } from "node:dns";
import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { Readable } from "node:stream";

/** The most bytes of a body readPage reads. */
export const MAX_BYTES = 512 * 1024;
/** The most characters of text a page yields, unless told. */
export const MAX_CHARS = 8_000;
/** The most redirects readPage follows. */
export const MAX_REDIRECTS = 5;
/** How long one request may take. */
export const TIMEOUT_MS = 10_000;

/** Every address a host name resolves to. */
export type Resolve = (host: string) => Promise<string[]>;

const resolveAll: Resolve = async (host) =>
  (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);

export type ReadOptions = {
  fetch?: typeof fetch;
  resolve?: Resolve;
};

// --- Address checks ---------------------------------------------------------

/** IPv4 ranges readPage refuses, as [first octets, prefix length]. */
const BLOCKED_V4: [number[], number][] = [
  [[0], 8], // "this" network
  [[10], 8], // private
  [[100, 64], 10], // shared (carrier-grade NAT)
  [[127], 8], // loopback
  [[169, 254], 16], // link-local, where cloud metadata services answer
  [[172, 16], 12], // private
  [[192, 168], 16], // private
  [[192, 0, 0], 24], // IETF protocol assignments
  [[198, 18], 15], // benchmarking
  [[224], 4], // multicast
  [[240], 4], // reserved, and broadcast 255.255.255.255
];

function v4ToNumber(address: string): number {
  return address.split(".").reduce((n, octet) => n * 256 + Number(octet), 0);
}

function blockedV4(address: string): boolean {
  const n = v4ToNumber(address);
  return BLOCKED_V4.some(([octets, bits]) => {
    const base = v4ToNumber([...octets, 0, 0, 0, 0].slice(0, 4).join("."));
    const size = 2 ** (32 - bits);
    return n >= base && n < base + size;
  });
}

/** The 8 16-bit groups of an IPv6 address, with any dotted IPv4 tail. */
function v6Groups(address: string): number[] {
  let text = address.toLowerCase().split("%")[0];
  const tail = text.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (tail) {
    const n = v4ToNumber(tail[1]);
    text =
      text.slice(0, -tail[1].length) +
      `${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const [head, rest] = text.split("::");
  const parse = (part: string | undefined) =>
    part ? part.split(":").map((g) => parseInt(g, 16)) : [];
  const left = parse(head);
  const right = parse(rest);
  const zeros = rest === undefined ? [] : Array(8 - left.length - right.length);
  return [...left, ...zeros.fill(0), ...right];
}

/** The IPv4 address held in two 16-bit groups. */
function v4From(high: number, low: number): string {
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
}

function blockedV6(address: string): boolean {
  const g = v6Groups(address);
  const zero = (from: number, to: number) =>
    g.slice(from, to).every((x) => x === 0);
  if (zero(0, 7) && g[7] <= 1) return true; // :: and ::1
  // Forms that carry an IPv4 address: judge the IPv4 address inside.
  // IPv4-mapped ::ffff:a.b.c.d and IPv4-compatible ::a.b.c.d.
  if (zero(0, 5) && (g[5] === 0xffff || g[5] === 0)) {
    return blockedV4(v4From(g[6], g[7]));
  }
  // IPv4-translated ::ffff:0:a.b.c.d.
  if (zero(0, 4) && g[4] === 0xffff && g[5] === 0) {
    return blockedV4(v4From(g[6], g[7]));
  }
  // NAT64 64:ff9b::a.b.c.d.
  if (g[0] === 0x64 && g[1] === 0xff9b && zero(2, 6)) {
    return blockedV4(v4From(g[6], g[7]));
  }
  // 6to4 2002:aabb:ccdd::/48.
  if (g[0] === 0x2002) return blockedV4(v4From(g[1], g[2]));
  if ((g[0] & 0xff00) === 0xff00) return true; // multicast ff00::/8
  if ((g[0] & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
  if ((g[0] & 0xfe00) === 0xfc00) return true; // unique-local fc00::/7
  return false;
}

/** True when readPage must not connect to this IP address. */
export function isBlockedAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return blockedV4(address);
  if (version === 6) return blockedV6(address);
  return true;
}

function refuse(url: URL | string, why: string): never {
  throw new Error(
    `Refused to read ${url}: ${why}. read_url only reads public http and https web pages.`,
  );
}

/** Throws unless the URL is http(s) on a public host. */
async function checkUrl(url: URL, resolve: Resolve): Promise<void> {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    refuse(url, `the scheme ${url.protocol} is not allowed`);
  }
  if (url.username || url.password) {
    refuse(url, "URLs with a user name or password are not allowed");
  }
  // URL keeps IPv6 literals in brackets and normalises IPv4 forms such as
  // 2130706433 or 0x7f.1 to dotted decimal.
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const name = host.toLowerCase();
  if (name === "localhost" || name.endsWith(".localhost")) {
    refuse(url, `${host} is the local machine`);
  }
  if (name.endsWith(".internal")) refuse(url, `${host} is an internal name`);
  if (isIP(host)) {
    if (isBlockedAddress(host)) refuse(url, `${host} is a private address`);
    return;
  }
  // The connection resolves the name again; guardedLookup checks that
  // answer too, so a DNS server that changes its answer (DNS rebinding) is
  // caught there.
  let addresses: string[];
  try {
    addresses = await resolve(host);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOTFOUND" || code === "ENODATA") addresses = [];
    else {
      throw new Error(
        `Could not look up the host ${host} (${code ?? "DNS error"}). Try again shortly.`,
      );
    }
  }
  if (addresses.length === 0) {
    throw new Error(
      `Could not find the host ${host}. Check the URL for typos.`,
    );
  }
  // The address itself stays out of the message: it would let the model map
  // internal DNS.
  if (addresses.some(isBlockedAddress)) {
    refuse(url, `${host} resolves to a private address`);
  }
}

/**
 * Whether an address is an http(s) URL on a public host. fetchPage checks
 * again on every hop; this only tells a caller early.
 */
export async function isPublic(
  address: string,
  resolve: Resolve = resolveAll,
): Promise<boolean> {
  if (!URL.canParse(address)) return false;
  try {
    await checkUrl(new URL(address), resolve);
    return true;
  } catch {
    return false;
  }
}

// --- Connecting ---------------------------------------------------------------

type DnsLookup = (
  hostname: string,
  options: { all: true; family?: number; hints?: number },
  callback: (
    error: NodeJS.ErrnoException | null,
    addresses: LookupAddress[],
  ) => void,
) => void;

/**
 * A DNS lookup for the connection itself. It refuses when any address is
 * blocked, so the IP the socket connects to is always one that was checked.
 */
export function guardedLookup(
  dnsLookup: DnsLookup = lookupCallback as DnsLookup,
): LookupFunction {
  return (hostname, options, callback) => {
    const { family, hints } = options as { family?: number; hints?: number };
    dnsLookup(hostname, { all: true, family, hints }, (error, addresses) => {
      if (!error && addresses.length === 0) {
        error = Object.assign(new Error(`No addresses for ${hostname}`), {
          code: "ENOTFOUND",
        });
      }
      if (!error && addresses.some((a) => isBlockedAddress(a.address))) {
        error = new Error(`${hostname} resolves to a private address`);
      }
      if (error) return callback(error, "", 0);
      if (options.all) return callback(null, addresses);
      callback(null, addresses[0].address, addresses[0].family);
    });
  };
}

const connectLookup = guardedLookup();

/**
 * A GET with node:http(s) whose DNS lookup goes through guardedLookup, so a
 * name can't pass checkUrl and then connect to a private address. It never
 * follows redirects; readPage does that, checking each hop.
 */
export async function guardedFetch(
  input: URL | RequestInfo,
  init: RequestInit = {},
): Promise<Response> {
  const url = new URL(String(input));
  const send = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const request = send(
      url,
      {
        method: "GET",
        headers: init.headers as Record<string, string>,
        lookup: connectLookup,
        signal: init.signal ?? undefined,
      },
      (response) => {
        const headers = new Headers();
        for (const [name, value] of Object.entries(response.headers)) {
          for (const item of [value ?? []].flat()) headers.append(name, item);
        }
        const status = response.statusCode ?? 0;
        // Response only takes 200 to 599; anything else is a broken server.
        if (status < 200 || status > 599) {
          response.destroy();
          reject(new Error(`the server answered an invalid status ${status}`));
          return;
        }
        const empty = [204, 205, 304].includes(status);
        if (empty) response.resume();
        try {
          resolve(
            new Response(
              empty
                ? null
                : (Readable.toWeb(response) as ReadableStream<Uint8Array>),
              { status, headers },
            ),
          );
        } catch (error) {
          response.destroy();
          reject(error);
        }
      },
    );
    request.on("error", reject);
    request.end();
  });
}

// --- Reading ----------------------------------------------------------------

/** Reads at most `max` bytes of a body, then cancels the rest. */
async function readCapped(
  body: ReadableStream<Uint8Array> | null,
  max: number,
): Promise<Uint8Array> {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < max) {
    const { done, value } = await reader.read();
    if (done) break;
    const part = value.subarray(0, max - size);
    chunks.push(part);
    size += part.length;
  }
  await reader.cancel().catch(() => {});
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/**
 * The media types read as a page. Matched whole, since an Office file's type
 * (application/vnd.openxmlformats-…) also contains "xml".
 */
const PAGE_TYPES =
  /^(text\/.*|application\/(xhtml\+xml|xml|json)|.*\+(xml|json))$/;

/** Decodes in the charset a Content-Type names, else as UTF-8. */
function decodeBody(bytes: Uint8Array, contentType: string): string {
  const charset = /;\s*charset\s*=\s*"?([^";\s]+)/.exec(contentType)?.[1];
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(charset);
  } catch {
    // TextDecoder throws on a label it doesn't know.
    decoder = new TextDecoder();
  }
  return decoder.decode(bytes);
}

/** `url` is the final address, after any redirects. */
export type FetchedPage = { html: string; url: string };

/** fetchPage, plus whether the body is HTML or some other kind of text. */
async function load(
  address: string,
  options: ReadOptions,
): Promise<FetchedPage & { isHtml: boolean }> {
  const send = options.fetch ?? guardedFetch;
  const resolve = options.resolve ?? resolveAll;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new Error(
      `"${address}" is not a valid URL. Give a full URL such as https://example.com/page.`,
    );
  }

  for (let hop = 0; ; hop++) {
    await checkUrl(url, resolve);
    let response: Response;
    try {
      response = await send(url, {
        redirect: "manual",
        headers: {
          accept: "text/html, text/plain;q=0.9, */*;q=0.1",
          "user-agent": "WorkBot/1.0 (read_url)",
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new Error(`Could not read ${url}: ${(error as Error).message}.`);
    }

    if (REDIRECTS.has(response.status)) {
      await response.body?.cancel().catch(() => {});
      const location = response.headers.get("location");
      if (!location) {
        throw new Error(`${url} redirected without saying where to.`);
      }
      if (hop >= MAX_REDIRECTS) {
        throw new Error(
          `${address} redirected more than ${MAX_REDIRECTS} times; giving up.`,
        );
      }
      try {
        url = new URL(location, url);
      } catch {
        throw new Error(`${url} redirected to an invalid URL.`);
      }
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(
        `Could not read ${url}: the server answered HTTP ${response.status}.`,
      );
    }

    const type = (response.headers.get("content-type") ?? "").toLowerCase();
    const mediaType = type.split(";")[0].trim();
    if (type && !PAGE_TYPES.test(mediaType)) {
      await response.body?.cancel().catch(() => {});
      throw new Error(
        `${url} is ${mediaType}, not a web page, so read_url can't read it.`,
      );
    }

    let bytes: Uint8Array;
    try {
      bytes = await readCapped(response.body, MAX_BYTES);
    } catch (error) {
      throw new Error(`Could not read ${url}: ${(error as Error).message}.`);
    }
    const html = decodeBody(bytes, type);
    return {
      html,
      url: url.href,
      isHtml: type.includes("html") || /^\s*</.test(html),
    };
  }
}

/**
 * Fetches a public web page. Refuses non-http(s) schemes, localhost,
 * `.internal` names and private, shared and link-local addresses, checking
 * every redirect hop. Reads at most 512 KB of the body. Throws, naming the
 * HTTP status, when the server doesn't answer with a page.
 */
export async function fetchPage(
  address: string,
  options: ReadOptions = {},
): Promise<FetchedPage> {
  const { html, url } = await load(address, options);
  return { html, url };
}

/** The text of a public web page, fetched with fetchPage's guards. */
export async function readPage(
  address: string,
  options: ReadOptions = {},
): Promise<string> {
  const { html, isHtml } = await load(address, options);
  return isHtml ? extractText(html) : collapse(html);
}

// --- Text extraction --------------------------------------------------------

const BLOCK_TAGS =
  "address|article|aside|blockquote|br|dd|div|dl|dt|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|title|tr|ul";

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  copy: "©",
  reg: "®",
  trade: "™",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  euro: "€",
  pound: "£",
};

export function decodeEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (match, code: string) => {
      if (code[0] === "#") {
        const n =
          code[1] === "x" || code[1] === "X"
            ? parseInt(code.slice(2), 16)
            : parseInt(code.slice(1), 10);
        return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : match;
      }
      // Own keys only: "constructor" and the like are inherited by every object.
      const name = code.toLowerCase();
      return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : match;
    },
  );
}

/** Trims each line, collapses runs of spaces, drops blank lines, caps length. */
function collapse(text: string, max = MAX_CHARS): string {
  return (
    text
      .split("\n")
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join("\n")
      .slice(0, max)
      // Don't end on half of a surrogate pair or on whitespace.
      .replace(/[\ud800-\udbff]$/, "")
      .trimEnd()
  );
}

/**
 * Plain text of an HTML page: drops scripts, styles and tags, turns block
 * boundaries into line breaks, decodes common entities and collapses
 * whitespace. At most `max` characters, 8,000 by default.
 */
export function extractText(html: string, max = MAX_CHARS): string {
  const text = html
    .replace(/<!--[\s\S]*?(-->|$)/g, "")
    // An unclosed script (cut off by the byte cap) runs to the end.
    // [^<>] rather than [^>]: a "<" with no ">" then fails at the next "<"
    // instead of scanning to the end, which made hostile pages quadratic.
    .replace(/<(script|style|noscript)\b[^<>]*>[\s\S]*?(<\/\1\s*>|$)/gi, "")
    // In HTML a line break in the source is just a space.
    .replace(/\s+/g, " ")
    .replace(new RegExp(`<\\/?(${BLOCK_TAGS})\\b[^<>]*>`, "gi"), "\n")
    .replace(/<\/?(td|th)\b[^<>]*>/gi, " ")
    .replace(/<[^<>]*>/g, "");
  return collapse(decodeEntities(text), max);
}
