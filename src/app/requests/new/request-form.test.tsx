import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { customer } from "@/lib/customer";

import { RequestForm } from "./request-form";

// Static rendering never submits a form, so the test sets the state itself.
const { useActionState } = vi.hoisted(() => ({ useActionState: vi.fn() }));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useActionState,
}));

beforeEach(() => {
  useActionState.mockReset();
  useActionState.mockReturnValue([{}, vi.fn(), false]);
});

describe("RequestForm", () => {
  test("announces that fields need fixing", () => {
    useActionState.mockReturnValue([
      {
        errors: { title: ["Enter a title"], team: ["Choose a team"] },
      },
      vi.fn(),
      false,
    ]);

    const html = renderToStaticMarkup(<RequestForm teams={customer.teams} />);

    expect(html.match(/role="alert"/g)).toHaveLength(1);
    expect(html).toMatch(/role="alert"[^>]*>2 fields need fixing</);
  });

  test("says 1 field needs fixing for one error", () => {
    useActionState.mockReturnValue([
      { errors: { title: ["Enter a title"] } },
      vi.fn(),
      false,
    ]);

    const html = renderToStaticMarkup(<RequestForm teams={customer.teams} />);

    expect(html).toMatch(/role="alert"[^>]*>1 field needs fixing</);
  });

  test("drops the announcement while submitting, so it is said again", () => {
    useActionState.mockReturnValue([
      { errors: { title: ["Enter a title"] } },
      vi.fn(),
      true,
    ]);

    const html = renderToStaticMarkup(<RequestForm teams={customer.teams} />);

    expect(html).not.toContain('role="alert"');
  });

  test("links each error to its field", () => {
    useActionState.mockReturnValue([
      { errors: { title: ["Enter a title"] } },
      vi.fn(),
      false,
    ]);

    const html = renderToStaticMarkup(<RequestForm teams={customer.teams} />);

    expect(html).toContain('aria-describedby="title-error"');
    expect(html).toContain('id="title-error"');
  });

  test("marks title, details and team as required", () => {
    const html = renderToStaticMarkup(<RequestForm teams={customer.teams} />);

    expect(html.match(/aria-required="true"/g)).toHaveLength(3);
    // The browser's own check would hide the server's messages.
    expect(html).not.toMatch(/ required(=|\s|>)/);
  });

  test("keeps what was typed after an error", () => {
    useActionState.mockReturnValue([
      {
        errors: { team: ["Choose a team"] },
        values: {
          title: "New laptop",
          details: "Mine no longer charges.",
          team: "",
          priority: "medium",
        },
      },
      vi.fn(),
      false,
    ]);

    const html = renderToStaticMarkup(<RequestForm teams={customer.teams} />);

    expect(html).toContain('value="New laptop"');
    expect(html).toContain("Mine no longer charges.</textarea>");
  });

  test("renders the four fields with their labels and defaults", () => {
    const html = renderToStaticMarkup(<RequestForm teams={customer.teams} />);

    for (const label of ["Title", "Details", "Team", "Priority"]) {
      expect(html).toContain(`>${label}</label>`);
    }
    for (const name of ["title", "details", "team", "priority"]) {
      expect(html).toContain(`name="${name}"`);
    }
    expect(html).toContain('value="" selected="">Choose a team</option>');
    expect(html).toContain('value="medium" selected="">Medium</option>');
    expect(html).toContain("Submit request");
    expect(html).not.toContain('aria-invalid="true"');
  });
});
