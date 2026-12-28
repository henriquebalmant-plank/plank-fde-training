import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import ErrorPage from "./error";

function render(error: unknown) {
  return renderToStaticMarkup(<ErrorPage error={error} retry={() => {}} />);
}

describe("error page", () => {
  it("shows the reference that matches the server log", () => {
    const html = render(Object.assign(new Error("boom"), { digest: "123" }));

    expect(html).toContain("Reference: 123");
  });

  it("shows no reference without one, and never the message", () => {
    const html = render(new Error("secret"));

    expect(html).not.toContain("Reference");
    expect(html).not.toContain("secret");
  });

  it("announces the failure and offers a retry", () => {
    const html = render(new Error("boom"));

    expect(html).toContain('role="alert"');
    expect(html).toContain("Try again");
    expect(html).toContain('href="/api/health"');
  });
});
