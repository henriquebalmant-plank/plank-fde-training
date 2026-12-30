import { beforeEach, describe, expect, test, vi } from "vitest";

import { signInAs, signOut } from "@/lib/fixtures/signed-in";
import { createRequest } from "@/lib/requests";

import { generateMetadata } from "./page";

// Only the metadata is under test, so the component that draws the request
// stays out of the run.
vi.mock("./request-detail", () => ({ RequestDetail: () => null }));
vi.mock("next/headers", async () => {
  const fixture = await import("@/lib/fixtures/signed-in");
  return fixture.nextHeaders;
});
vi.mock("@/lib/config", () => ({
  config: { environment: "local", customer: "acme", databaseUrl: "memory://" },
}));

const metadataFor = (id: string) =>
  generateMetadata({ params: Promise.resolve({ id }) });

describe("generateMetadata", () => {
  beforeEach(async () => {
    await signInAs("viewer");
  });

  test("titles the page with the request's title", async () => {
    const result = await createRequest({
      title: "New laptop",
      details: "My laptop no longer charges.",
      team: "operations",
    });
    if (!result.success) throw new Error("setup failed");

    const metadata = await metadataFor(result.request.id);

    expect(metadata.title).toBe("New laptop");
    expect(JSON.stringify(metadata)).not.toContain("no longer charges");

    // The title says that the request exists, and what it is about.
    signOut();
    expect((await metadataFor(result.request.id)).title).toBe("Request");
  });

  test("falls back to Request for an unknown id", async () => {
    const metadata = await metadataFor(crypto.randomUUID());

    expect(metadata.title).toBe("Request");
  });
});
