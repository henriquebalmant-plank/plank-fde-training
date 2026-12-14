// The read_url and web_search tools. Loaded by the terminal chat as plain
// Node, so it imports neither `server-only` nor `@/lib/config`; fetch and the
// DNS resolver come in as options so tests can pass fakes.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { z } from "zod";
import { tool } from "./define";

/** The most bytes of a body readPage reads. */
export const MAX_BYTES = 512 * 1024;
/** The most characters of text a page yields. */
export const MAX_CHARS = 8_000;
/** The most redirects readPage follows. */
export const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 10_000;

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

function blockedV6(address: string): boolean {
  const g = v6Groups(address);
  const firstFive = g.slice(0, 5).every((x) => x === 0);
  // IPv4-mapped (::ffff:a.b.c.d): judge the IPv4 address inside.
  if (firstFive && g[5] === 0xffff) {
    return blockedV4(`${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`);
  }
  if (firstFive && g[5] === 0 && g[6] === 0 && g[7] <= 1) return true; // :: and ::1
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
  // fetch resolves the name again, so a DNS server that answers differently
  // the second time (DNS rebinding) is not caught here.
  const addresses = await resolve(host).catch((): string[] => []);
  if (addresses.length === 0) {
    throw new Error(
      `Could not find the host ${host}. Check the URL for typos.`,
    );
  }
  const blocked = addresses.find(isBlockedAddress);
  if (blocked)
    refuse(url, `${host} resolves to the private address ${blocked}`);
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
 * Fetches a public web page and returns its text. Refuses non-http(s)
 * schemes, localhost, `.internal` names and private, shared and link-local
 * addresses, checking every redirect hop. Reads at most 512 KB of the body.
 */
export async function readPage(
  address: string,
  options: ReadOptions = {},
): Promise<string> {
  const fetchPage = options.fetch ?? fetch;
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
    const response = await fetchPage(url, {
      redirect: "manual",
      headers: {
        accept: "text/html, text/plain;q=0.9, */*;q=0.1",
        "user-agent": "WorkBot/1.0 (read_url)",
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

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
      url = new URL(location, url);
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(
        `Could not read ${url}: the server answered HTTP ${response.status}.`,
      );
    }

    const type = (response.headers.get("content-type") ?? "").toLowerCase();
    if (type && !/^text\/|html|xml|json/.test(type)) {
      await response.body?.cancel().catch(() => {});
      throw new Error(
        `${url} is ${type.split(";")[0]}, not a web page, so read_url can't read it.`,
      );
    }

    const bytes = await readCapped(response.body, MAX_BYTES);
    const body = new TextDecoder().decode(bytes);
    return type.includes("html") || /^\s*</.test(body)
      ? extractText(body)
      : collapse(body);
  }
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
};

function decodeEntities(text: string): string {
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
      return ENTITIES[code.toLowerCase()] ?? match;
    },
  );
}

/** Trims each line, collapses runs of spaces, drops blank lines, caps length. */
function collapse(text: string): string {
  return text
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, MAX_CHARS);
}

/**
 * Plain text of an HTML page: drops scripts, styles and tags, turns block
 * boundaries into line breaks, decodes common entities and collapses
 * whitespace. At most 8,000 characters.
 */
export function extractText(html: string): string {
  const text = html
    .replace(/<!--[\s\S]*?(-->|$)/g, "")
    // An unclosed script (cut off by the byte cap) runs to the end.
    .replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?(<\/\1\s*>|$)/gi, "")
    // In HTML a line break in the source is just a space.
    .replace(/\s+/g, " ")
    .replace(new RegExp(`<\\/?(${BLOCK_TAGS})\\b[^>]*>`, "gi"), "\n")
    .replace(/<\/?(td|th)\b[^>]*>/gi, " ")
    .replace(/<[^>]*>/g, "");
  return collapse(decodeEntities(text));
}

// --- Search -----------------------------------------------------------------

export type SearchResult = { title: string; url: string; snippet: string };

export type SearchOptions = {
  key: string;
  fetch?: typeof fetch;
  /** How many results to ask for. Default 5. */
  count?: number;
};

export const BRAVE_SEARCH_URL =
  "https://api.search.brave.com/res/v1/web/search";

const BraveResponse = z.object({
  web: z
    .object({
      results: z.array(
        z.object({
          title: z.string(),
          url: z.string(),
          description: z.string().optional(),
        }),
      ),
    })
    .optional(),
});

/** Top web results for a query from the Brave Search API. */
export async function searchWeb(
  query: string,
  options: SearchOptions,
): Promise<SearchResult[]> {
  const fetchResults = options.fetch ?? fetch;
  const url = new URL(BRAVE_SEARCH_URL);
  url.searchParams.set("q", query);
  url.searchParams.set("count", String(options.count ?? 5));
  const response = await fetchResults(url, {
    headers: {
      accept: "application/json",
      "x-subscription-token": options.key,
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    const why =
      response.status === 429
        ? "the search rate limit was reached; wait and try again"
        : response.status === 401 || response.status === 403
          ? "the Brave Search key was refused"
          : `Brave Search answered HTTP ${response.status}`;
    throw new Error(`Web search failed: ${why}.`);
  }
  const parsed = BraveResponse.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error(
      "Web search failed: Brave Search sent an unexpected answer.",
    );
  }
  return (parsed.data.web?.results ?? []).map((r) => ({
    title: decodeEntities(r.title.replace(/<[^>]*>/g, "")),
    url: r.url,
    snippet: decodeEntities((r.description ?? "").replace(/<[^>]*>/g, "")),
  }));
}

// --- Tools ------------------------------------------------------------------

export function readUrlTool(options: ReadOptions = {}) {
  return tool({
    name: "read_url",
    description:
      "Read the text of a public web page. Call it when the user gives a URL or asks what a page says, " +
      "or when a web_search result looks relevant and its snippet is not enough. " +
      'Example: {"url": "https://nextjs.org/blog"}. Returns up to 8,000 characters of plain text. ' +
      "It cannot read localhost, internal or private network addresses.",
    input: z.object({
      url: z.string().describe("The full http or https URL of the page"),
    }),
    async run({ url }) {
      const text = await readPage(url, options);
      if (!text) return `${url} has no readable text.`;
      return text;
    },
  });
}

export function webSearchTool(options: SearchOptions) {
  return tool({
    name: "web_search",
    description:
      "Search the web with Brave Search. Call it for facts that may be newer than your training, " +
      "or that are not in WorkBot's company policies: news, prices, releases, public documentation. " +
      'Example: {"query": "Next.js 16 release date"}. Returns the top results with title, URL and snippet; ' +
      "call read_url on a result to read the whole page.",
    input: z.object({
      query: z.string().min(1).describe("What to search for, in a few words"),
    }),
    async run({ query }) {
      const results = await searchWeb(query, options);
      if (results.length === 0) {
        throw new Error(
          `No results found for "${query}". Try broadening the search or using different words.`,
        );
      }
      return results
        .map((r, i) => `${i + 1}. ${r.title}\n${r.url}\n${r.snippet}`)
        .join("\n\n");
    },
  });
}
