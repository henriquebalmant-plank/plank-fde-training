import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { RequestForm } from "./request-form";

describe("RequestForm", () => {
  test("renders the four fields with their labels and defaults", () => {
    const html = renderToStaticMarkup(<RequestForm />);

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
