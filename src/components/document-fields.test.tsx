import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";

import { DocumentFields } from "./document-fields";

/** Each row's text without tags, such as "Due date|2026-12-31|Check". */
function rows(
  data: Record<string, unknown>,
  review: string[] = [],
  confidence: Record<string, number> = {},
): string[] {
  const html = renderToStaticMarkup(
    <DocumentFields data={data} review={review} confidence={confidence} />,
  );
  return html
    .split(/(?=<dt)/)
    .slice(1)
    .map((row) =>
      row
        .replace(/<[^>]*>/g, "|")
        .replace(/\|+/g, "|")
        .replace(/^\||\|$/g, ""),
    );
}

test("lists an invoice's fields with readable labels and amounts", () => {
  expect(
    rows({
      vendor: "acme Supplies",
      dueDate: "2026-12-31",
      lines: [
        {
          description: "Pallet wrap",
          quantity: 40,
          unitPrice: 18.5,
          amount: 740,
        },
        { description: "Freight", quantity: null, unitPrice: 180, amount: 180 },
      ],
      total: 1551.35,
    }),
  ).toEqual([
    "Vendor|acme Supplies",
    "Due date|2026-12-31",
    "Lines|Pallet wrap · 40 × 18.50 · 740.00|Freight · 180.00 · 180.00",
    "Total|1,551.35",
  ]);
});

test("reads null, an empty text and an empty list as not stated", () => {
  expect(rows({ terms: null, number: "", actions: [] })).toEqual([
    "Terms|Not stated",
    "Number|Not stated",
    "Actions|Not stated",
  ]);
});

test("shows zero as a value", () => {
  expect(rows({ tax: 0 })).toEqual(["Tax|0.00"]);
});

test("shows choices, lists and records inside a field", () => {
  expect(
    rows({
      intent: "complaint",
      actions: ["Replace the cartons", "Confirm a date"],
      fields: [{ name: "Account", value: "20418" }],
      salary: { min: 52000, max: 60000, currency: "USD", period: "year" },
    }),
  ).toEqual([
    "Intent|Complaint",
    "Actions|Replace the cartons|Confirm a date",
    "Fields|Account: 20418",
    "Salary|Min 52,000 · Max 60,000 · Currency USD · Period Year",
  ]);
});

test("puts a Check badge only on the fields to review", () => {
  const data = { vendor: "Acme", dueDate: "2026-12-31", terms: null };

  expect(rows(data, ["dueDate", "terms"])).toEqual([
    "Vendor|Acme",
    "Due date|2026-12-31|Check",
    "Terms|Not stated|Check",
  ]);
});

test("gives the confidence in the badge's title", () => {
  const html = renderToStaticMarkup(
    <DocumentFields
      data={{ vendor: "Acme", total: 12 }}
      confidence={{ vendor: 0.98, total: 0.55 }}
      review={["total"]}
    />,
  );

  expect(html).toContain('title="Confidence 55%"');
  expect(html).not.toContain("98%");
});

test("reads the confidence out with the badge", () => {
  const html = renderToStaticMarkup(
    <DocumentFields
      data={{ total: 12 }}
      confidence={{ total: 0.55 }}
      review={["total"]}
    />,
  );

  expect(html).toMatch(/<span class="sr-only">[^<]*confidence 55%<\/span>/);
});

test("says only Check without a score", () => {
  const html = renderToStaticMarkup(
    <DocumentFields data={{ total: 12 }} confidence={{}} review={["total"]} />,
  );

  expect(html).toContain(">Check<");
  expect(html).not.toContain("confidence");
});
