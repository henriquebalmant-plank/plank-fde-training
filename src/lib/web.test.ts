import { describe, expect, test } from "vitest";
import {
  MAX_BYTES,
  MAX_CHARS,
  MAX_REDIRECTS,
  extractText,
  fetchPage,
  guardedFetch,
  guardedLookup,
  isBlockedAddress,
  isPublic,
  readPage,
  type Resolve,
} from "./web";

type Call = { url: string; init?: RequestInit };

/** A fake fetch that answers each call with the next response and records it. */
function fakeFetch(...responses: Response[]) {
  const calls: Call[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    const next = responses.shift();
    if (!next) throw new Error("unexpected fetch");
    return next;
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

const html = (body: string) =>
  new Response(body, { headers: { "content-type": "text/html" } });

const redirect = (location: string, status = 302) =>
  new Response(null, { status, headers: { location } });

/** A resolver that maps names to addresses and records each lookup. */
function fakeResolve(table: Record<string, string[]>) {
  const asked: string[] = [];
  const resolve: Resolve = async (host) => {
    asked.push(host);
    if (!(host in table)) {
      throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
    }
    return table[host];
  };
  return { resolve, asked };
}

const publicDns = fakeResolve({
  "example.com": ["93.184.215.14"],
  "next.example.com": ["93.184.215.15"],
}).resolve;

describe("isBlockedAddress", () => {
  test.each([
    "0.0.0.0",
    "10.0.0.1",
    "10.255.255.255",
    "100.64.0.1",
    "100.127.255.255",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "::",
    "::1",
    "fe80::1",
    "febf::1",
    "fc00::1",
    "fd12:3456::1",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
    "::ffff:a9fe:a9fe",
    "::ffff:10.1.2.3",
  ])("blocks %s", (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  test.each([
    "8.8.8.8",
    "93.184.215.14",
    "100.63.255.255",
    "100.128.0.0",
    "172.15.255.255",
    "172.32.0.0",
    "192.169.0.1",
    "2606:4700::1111",
    "::ffff:8.8.8.8",
  ])("allows %s", (address) => {
    expect(isBlockedAddress(address)).toBe(false);
  });
});

describe("readPage refusals", () => {
  test.each([
    ["file:///etc/passwd", "scheme file:"],
    ["ftp://example.com/", "scheme ftp:"],
    ["http://localhost:3000/", "local machine"],
    ["http://LOCALHOST./", "local machine"],
    ["http://app.localhost/", "local machine"],
    ["http://metadata.google.internal/", "internal name"],
    ["http://127.0.0.1/", "private address"],
    ["http://2130706433/", "private address"],
    ["http://0x7f.1/", "private address"],
    ["http://10.0.0.5/", "private address"],
    ["http://172.20.1.1/", "private address"],
    ["http://192.168.0.1/", "private address"],
    ["http://100.64.1.1/", "private address"],
    ["http://169.254.169.254/latest/meta-data/", "private address"],
    ["http://0.0.0.0/", "private address"],
    ["http://[::1]/", "private address"],
    ["http://[fe80::1]/", "private address"],
    ["http://[fd00::1]/", "private address"],
    ["http://[::ffff:127.0.0.1]/", "private address"],
  ])("refuses %s without fetching", async (url, why) => {
    const { fetch, calls } = fakeFetch();
    await expect(readPage(url, { fetch, resolve: publicDns })).rejects.toThrow(
      why,
    );
    expect(calls).toHaveLength(0);
  });

  test("refuses a host name that resolves to a private address", async () => {
    const { fetch, calls } = fakeFetch();
    const { resolve } = fakeResolve({ "evil.example": ["10.0.0.7"] });
    await expect(
      readPage("https://evil.example/", { fetch, resolve }),
    ).rejects.toThrow("evil.example resolves to a private address");
    expect(calls).toHaveLength(0);
  });

  test("refuses when any one of the resolved addresses is private", async () => {
    const { fetch, calls } = fakeFetch();
    const { resolve } = fakeResolve({
      "mixed.example": ["93.184.215.14", "::1"],
    });
    await expect(
      readPage("https://mixed.example/", { fetch, resolve }),
    ).rejects.toThrow("mixed.example resolves to a private address");
    expect(calls).toHaveLength(0);
  });

  test("says so when the host can't be found", async () => {
    const { fetch } = fakeFetch();
    await expect(
      readPage("https://nowhere.example/", { fetch, resolve: publicDns }),
    ).rejects.toThrow("Could not find the host nowhere.example");
  });

  test("says so when the URL is not a URL", async () => {
    await expect(readPage("example.com/page")).rejects.toThrow(
      "is not a valid URL",
    );
  });
});

describe("isPublic", () => {
  test.each(["https://example.com/invoice", "http://93.184.215.14/"])(
    "accepts %s",
    async (address) => {
      expect(await isPublic(address, publicDns)).toBe(true);
    },
  );

  test.each([
    "not a url",
    "/invoice",
    "ftp://example.com/invoice",
    "file:///etc/passwd",
    "http://localhost:3000/",
    "http://127.0.0.1/",
    "http://[::1]/",
    "http://169.254.169.254/latest/meta-data",
    "http://db.internal/",
    "https://user:secret@example.com/",
    "https://unknown.example.com/",
  ])("refuses %s", async (address) => {
    expect(await isPublic(address, publicDns)).toBe(false);
  });

  test("refuses a host name that resolves to a private address", async () => {
    const { resolve } = fakeResolve({ "intranet.example.com": ["10.0.0.5"] });
    expect(await isPublic("https://intranet.example.com/", resolve)).toBe(
      false,
    );
  });
});

describe("readPage redirects", () => {
  test("follows redirects by hand and checks every hop", async () => {
    const { fetch, calls } = fakeFetch(
      redirect("https://next.example.com/a", 301),
      redirect("/b", 307),
      html("<p>Arrived</p>"),
    );
    const { resolve, asked } = fakeResolve({
      "example.com": ["93.184.215.14"],
      "next.example.com": ["93.184.215.15"],
    });
    expect(await readPage("https://example.com/", { fetch, resolve })).toBe(
      "Arrived",
    );
    expect(calls.map((c) => c.url)).toEqual([
      "https://example.com/",
      "https://next.example.com/a",
      "https://next.example.com/b",
    ]);
    expect(calls.every((c) => c.init?.redirect === "manual")).toBe(true);
    expect(asked).toEqual([
      "example.com",
      "next.example.com",
      "next.example.com",
    ]);
  });

  test("refuses a redirect to the cloud metadata address", async () => {
    const { fetch, calls } = fakeFetch(
      redirect("http://169.254.169.254/latest/meta-data/"),
    );
    await expect(
      readPage("https://example.com/", { fetch, resolve: publicDns }),
    ).rejects.toThrow("169.254.169.254 is a private address");
    expect(calls).toHaveLength(1);
  });

  test("refuses a redirect to a host that resolves privately", async () => {
    const { fetch, calls } = fakeFetch(redirect("http://sneaky.example/"));
    const { resolve } = fakeResolve({
      "example.com": ["93.184.215.14"],
      "sneaky.example": ["192.168.1.10"],
    });
    await expect(
      readPage("https://example.com/", { fetch, resolve }),
    ).rejects.toThrow("sneaky.example resolves to a private address");
    expect(calls).toHaveLength(1);
  });

  test("refuses a redirect to another scheme", async () => {
    const { fetch } = fakeFetch(redirect("file:///etc/passwd"));
    await expect(
      readPage("https://example.com/", { fetch, resolve: publicDns }),
    ).rejects.toThrow("scheme file:");
  });

  test(`gives up after ${MAX_REDIRECTS} redirects`, async () => {
    const { fetch, calls } = fakeFetch(
      ...Array.from({ length: MAX_REDIRECTS + 1 }, (_, i) =>
        redirect(`/hop-${i}`),
      ),
    );
    await expect(
      readPage("https://example.com/", { fetch, resolve: publicDns }),
    ).rejects.toThrow(`more than ${MAX_REDIRECTS} times`);
    expect(calls).toHaveLength(MAX_REDIRECTS + 1);
  });
});

describe("fetchPage", () => {
  test("returns the HTML and the address after redirects", async () => {
    const { fetch } = fakeFetch(
      redirect("https://next.example.com/a"),
      html("<p>Arrived</p>"),
    );
    expect(
      await fetchPage("https://example.com/", { fetch, resolve: publicDns }),
    ).toEqual({ html: "<p>Arrived</p>", url: "https://next.example.com/a" });
  });

  test("refuses a private address, also behind a redirect", async () => {
    const { fetch, calls } = fakeFetch(redirect("http://10.0.0.5/"));
    const options = { fetch, resolve: publicDns };
    await expect(fetchPage("http://127.0.0.1/", options)).rejects.toThrow(
      "private address",
    );
    expect(calls).toHaveLength(0);
    await expect(fetchPage("https://example.com/", options)).rejects.toThrow(
      "10.0.0.5 is a private address",
    );
    expect(calls).toHaveLength(1);
  });

  test("names the status of a missing page", async () => {
    const { fetch } = fakeFetch(new Response("nope", { status: 404 }));
    await expect(
      fetchPage("https://example.com/", { fetch, resolve: publicDns }),
    ).rejects.toThrow("HTTP 404");
  });
});

describe("readPage bodies", () => {
  test("reads at most 512 KB of a body", async () => {
    let pulled = 0;
    let cancelled = false;
    const chunk = new TextEncoder().encode("a".repeat(64 * 1024));
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += chunk.length;
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    const { fetch } = fakeFetch(
      new Response(body, { headers: { "content-type": "text/plain" } }),
    );
    const text = await readPage("https://example.com/", {
      fetch,
      resolve: publicDns,
    });
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThanOrEqual(MAX_BYTES + 2 * chunk.length);
    expect(text).toBe("a".repeat(MAX_CHARS));
  });

  test("ignores the bytes past the cap inside a chunk", async () => {
    // A page whose text starts past the cap yields nothing of it.
    const page = "x".repeat(MAX_BYTES - 3) + "<p>hidden</p>";
    const { fetch } = fakeFetch(html(page));
    const text = await readPage("https://example.com/", {
      fetch,
      resolve: publicDns,
    });
    expect(text).not.toContain("hidden");
  });

  test("keeps the lines and angle brackets of plain text", async () => {
    const { fetch } = fakeFetch(
      new Response("a <b> c\nd", { headers: { "content-type": "text/plain" } }),
    );
    expect(
      await readPage("https://example.com/", { fetch, resolve: publicDns }),
    ).toBe("a <b> c\nd");
  });

  test("reports an HTTP error", async () => {
    const { fetch } = fakeFetch(new Response("nope", { status: 404 }));
    await expect(
      readPage("https://example.com/", { fetch, resolve: publicDns }),
    ).rejects.toThrow("HTTP 404");
  });

  const latin1Cafe = (contentType: string) =>
    new Response(new Uint8Array([0x63, 0x61, 0x66, 0xe9]), {
      headers: { "content-type": contentType },
    });

  test("decodes a page in the charset its Content-Type names", async () => {
    const { fetch } = fakeFetch(latin1Cafe("text/html; charset=iso-8859-1"));
    expect(
      await readPage("https://example.com/", { fetch, resolve: publicDns }),
    ).toContain("café");
  });

  test("reads a page with an unknown charset as UTF-8", async () => {
    const { fetch } = fakeFetch(
      new Response("café", {
        headers: { "content-type": "text/html; charset=nope" },
      }),
    );
    expect(
      await readPage("https://example.com/", { fetch, resolve: publicDns }),
    ).toBe("café");
  });

  test("refuses a Word document by its content type", async () => {
    const { fetch } = fakeFetch(
      new Response("PK", {
        headers: {
          "content-type":
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        },
      }),
    );
    await expect(
      readPage("https://example.com/a.docx", { fetch, resolve: publicDns }),
    ).rejects.toThrow("not a web page");
  });

  test.each([
    "application/xhtml+xml",
    "application/xml",
    "application/json; charset=utf-8",
    "application/rss+xml",
    "application/ld+json",
  ])("reads a body of type %s", async (contentType) => {
    const { fetch } = fakeFetch(
      new Response("ok", { headers: { "content-type": contentType } }),
    );
    expect(
      await readPage("https://example.com/", { fetch, resolve: publicDns }),
    ).toBe("ok");
  });

  test("refuses a body that is not text", async () => {
    const { fetch } = fakeFetch(
      new Response("%PDF", { headers: { "content-type": "application/pdf" } }),
    );
    await expect(
      readPage("https://example.com/a.pdf", { fetch, resolve: publicDns }),
    ).rejects.toThrow("application/pdf, not a web page");
  });
});

describe("extractText", () => {
  test("drops scripts, styles, noscript and tags", () => {
    expect(
      extractText(
        `<html><head><style>p{color:red}</style><script>alert("x<p>")</script></head>` +
          `<body><noscript>Enable JS</noscript><span>Hello <b>world</b></span></body></html>`,
      ),
    ).toBe("Hello world");
  });

  test("drops an unclosed script cut off by the byte cap", () => {
    expect(extractText("<p>Kept</p><script>var secret = 1")).toBe("Kept");
  });

  test("turns block boundaries into line breaks", () => {
    expect(
      extractText(
        "<h1>Title</h1><p>First</p><div>Second</div>Line<br>break<ul><li>One</li><li>Two</li></ul>",
      ),
    ).toBe("Title\nFirst\nSecond\nLine\nbreak\nOne\nTwo");
  });

  test("decodes common entities once", () => {
    expect(
      extractText(
        "<p>Tom &amp; Jerry &lt;3 &quot;cheese&quot; &#39;s &#x41; &amp;lt;</p>",
      ),
    ).toBe(`Tom & Jerry <3 "cheese" 's A &lt;`);
  });

  test("decodes currency entities and leaves unknown names alone", () => {
    expect(extractText("&euro;5 &pound;3 &constructor;")).toBe(
      "€5 £3 &constructor;",
    );
  });

  test("collapses whitespace and drops empty lines", () => {
    expect(
      extractText("<p>  a \n\t b  </p>\n\n<p></p><p>c&nbsp;&nbsp;d</p>"),
    ).toBe("a b\nc d");
  });

  test(`caps a page at ${MAX_CHARS} characters`, () => {
    expect(extractText(`<p>${"words".repeat(5_000)}</p>`)).toHaveLength(
      MAX_CHARS,
    );
    // A cut that lands on a space or inside an emoji's surrogate pair drops it.
    const spaced = extractText(`<p>${"word ".repeat(5_000)}</p>`);
    expect(spaced.length).toBeLessThanOrEqual(MAX_CHARS);
    expect(spaced).toBe(spaced.trimEnd());
    const emoji = extractText(`<p>${"x".repeat(MAX_CHARS - 1)}😀</p>`);
    expect(emoji).toBe("x".repeat(MAX_CHARS - 1));
  });
});

describe("review fixes", () => {
  test.each([
    "::ffff:0:10.0.0.1",
    "192.0.0.1",
    "198.18.0.1",
    "224.0.0.1",
    "240.0.0.1",
    "255.255.255.255",
    "::10.0.0.1",
    "64:ff9b::a9fe:a9fe",
    "64:ff9b::127.0.0.1",
    "2002:a9fe:a9fe::1",
    "ff02::1",
  ])("blocks %s", (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  test.each(["64:ff9b::808:808", "2002:808:808::1", "2606:4700::1111"])(
    "allows %s",
    (address) => {
      expect(isBlockedAddress(address)).toBe(false);
    },
  );

  test("the connection's lookup refuses a name that now resolves privately", async () => {
    // DNS rebinding: checkUrl saw a public address, the connection gets 169.254.169.254.
    const lookup = guardedLookup((_host, _options, callback) =>
      callback(null, [{ address: "169.254.169.254", family: 4 }]),
    );
    const error = await new Promise<Error | null>((resolve) =>
      lookup("rebind.example", {}, (err) => resolve(err)),
    );
    expect(error?.message).toBe("rebind.example resolves to a private address");
  });

  test("the connection's lookup passes a public address through", async () => {
    const lookup = guardedLookup((_host, _options, callback) =>
      callback(null, [{ address: "93.184.215.14", family: 4 }]),
    );
    const result = await new Promise<[string, number]>((resolve, reject) =>
      lookup("example.com", {}, (err, address, family) =>
        err ? reject(err) : resolve([address as string, family ?? 0]),
      ),
    );
    expect(result).toEqual(["93.184.215.14", 4]);
  });

  test("a DNS failure other than not-found says to try again", async () => {
    const resolve: Resolve = async () => {
      throw Object.assign(new Error("timeout"), { code: "EAI_AGAIN" });
    };
    const { fetch } = fakeFetch();
    await expect(
      readPage("https://example.com/", { fetch, resolve }),
    ).rejects.toThrow("Could not look up the host example.com (EAI_AGAIN)");
  });

  test("a redirect to an invalid URL is a readable error", async () => {
    const { fetch } = fakeFetch(redirect("http://[bad"));
    await expect(
      readPage("https://example.com/", { fetch, resolve: publicDns }),
    ).rejects.toThrow("redirected to an invalid URL");
  });

  test("extractText stays fast on a page of unclosed tags", () => {
    const start = performance.now();
    extractText("<".repeat(MAX_BYTES));
    extractText("<script".repeat(MAX_BYTES / 7));
    extractText("<div".repeat(MAX_BYTES / 4));
    expect(performance.now() - start).toBeLessThan(2_000);
  });

  test("refuses URLs with credentials", async () => {
    const { fetch, calls } = fakeFetch();
    await expect(
      readPage("https://user:pass@example.com/", { fetch, resolve: publicDns }),
    ).rejects.toThrow("user name or password");
    expect(calls).toHaveLength(0);
  });
});

describe("guardedFetch", () => {
  test("rejects a status outside 200 to 599 instead of crashing", async () => {
    const { createServer } = await import("node:net");
    // A raw server, since node:http won't send a status of 999.
    const server = createServer((socket) =>
      socket.end("HTTP/1.1 999 Odd\r\nContent-Length: 0\r\n\r\n"),
    );
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as { port: number };
    try {
      // guardedFetch itself, on a literal IP: readPage would refuse 127.0.0.1.
      await expect(
        guardedFetch(new URL(`http://127.0.0.1:${port}/`)),
      ).rejects.toThrow("invalid status 999");
    } finally {
      server.close();
    }
  });
});
