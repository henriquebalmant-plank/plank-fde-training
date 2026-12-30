import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { EntityField } from "./entity-field";

describe("EntityField", () => {
  test("marks a field optional only when nothing fills it", () => {
    const field = { name: "code", label: "Code", kind: "text" } as const;

    expect(renderToStaticMarkup(<EntityField {...field} />)).toContain(
      "Optional",
    );
    expect(
      renderToStaticMarkup(<EntityField {...field} required />),
    ).not.toContain("Optional");
    expect(
      renderToStaticMarkup(<EntityField {...field} initial="A" />),
    ).not.toContain("Optional");
  });

  test("shows what was typed and points at the error", () => {
    const html = renderToStaticMarkup(
      <EntityField
        name="email"
        label="Email"
        kind="email"
        value="nobody"
        errors={["Enter an email address."]}
      />,
    );

    expect(html).toContain('value="nobody"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="field-email-error"');
    expect(html).toContain('id="field-email-error"');
  });

  test("offers an empty choice only without a default", () => {
    const field = {
      name: "kind",
      label: "Kind",
      kind: "choice",
      options: ["A", "B"],
    } as const;

    expect(renderToStaticMarkup(<EntityField {...field} />)).toContain("None");
    const html = renderToStaticMarkup(<EntityField {...field} initial="B" />);
    expect(html).not.toContain("None");
    expect(html).toMatch(/<option[^>]*selected=""[^>]*>B</);
  });
});
