import { describe, expect, it } from "vitest";
import { bounds } from "./browser-agent";

describe("bounds", () => {
  it("from a portal address, allows the portal and public addresses only", () => {
    const allowed = bounds("https://portal.example.com/login");
    expect(allowed("https://portal.example.com/invoices?id=1")).toBe(true);
    expect(allowed("https://cdn.example.net/app.js")).toBe(true);
    expect(allowed("https://93.184.215.14/")).toBe(true);
    for (const blocked of [
      "http://127.0.0.1/",
      "http://2130706433/",
      "http://[::1]:3000/",
      "http://[::ffff:10.0.0.1]/",
      "http://localhost:3000/",
      "http://app.localhost./",
      "http://192.168.1.1/",
      "http://169.254.169.254/latest/meta-data/",
      "http://metadata.google.internal/",
      "https://user:secret@example.net/",
      "file:///etc/passwd",
      "blob:https://portal.example.com/1234",
      "ftp://example.net/",
      "not a url",
    ]) {
      expect(allowed(blocked), blocked).toBe(false);
    }
  });

  it("from a private address, allows that origin but no other private one", () => {
    const allowed = bounds("http://127.0.0.1:4000/portal");
    expect(allowed("http://127.0.0.1:4000/invoices")).toBe(true);
    expect(allowed("https://example.com/")).toBe(true);
    expect(allowed("http://127.0.0.1:5432/")).toBe(false);
    expect(allowed("https://127.0.0.1:4000/")).toBe(false);
    expect(allowed("http://localhost:4000/")).toBe(false);
    expect(allowed("http://10.0.0.1/")).toBe(false);
  });

  it("from a local file, allows that file but no other", () => {
    const allowed = bounds("file:///work/fixtures/portal.html");
    expect(allowed("file:///work/fixtures/portal.html?invoice=1#top")).toBe(
      true,
    );
    expect(allowed("https://example.com/")).toBe(true);
    expect(allowed("file:///work/fixtures/other.html")).toBe(false);
    expect(allowed("file:///work/fixtures/../../etc/passwd")).toBe(false);
    expect(allowed("file://server/work/fixtures/portal.html")).toBe(false);
    expect(allowed("http://127.0.0.1/")).toBe(false);
  });
});
