import { describe, expect, test } from "vitest";

import { generate, HEADER } from "./entity-generator";
import { EntitySchema } from "./entity-model";

const order = EntitySchema.parse({
  name: "purchaseOrder",
  plural: "purchaseOrders",
  label: "Purchase order",
  access: "employee",
  fields: [
    { name: "code", type: "text", required: true, max: 3 },
    { name: "total", type: "number", required: true, max: 0.5 },
    { name: "shipBy", type: "text" },
    { name: "kind", type: "choice", options: ["A", "B"], default: "B" },
  ],
});

describe("generate", () => {
  test("puts an employee's API under /api/admin and a customer's at the root", () => {
    const paths = (access: "employee" | "customer") => [
      ...generate([{ ...order, access }]).keys(),
    ];

    expect(paths("employee")).toContain(
      "src/app/api/admin/purchase-orders/route.ts",
    );
    expect(paths("customer")).toContain("src/app/api/purchase-orders/route.ts");
    expect(paths("customer").join()).not.toContain("admin");
  });

  test("starts every file with the header", () => {
    for (const text of generate([order]).values()) {
      expect(text.startsWith(HEADER)).toBe(true);
    }
  });

  test("makes a column nullable only without a value to put there", () => {
    const tables = generate([order]).get("src/generated/tables.ts");

    expect(tables).toContain("create table if not exists purchase_orders (");
    expect(tables).toContain('"code" text not null,');
    expect(tables).toContain('"total" double precision not null,');
    expect(tables).toContain('"ship_by" text,');
    expect(tables).toContain('"kind" text not null,');
    // schema.ts loads this file, and the modules load schema.ts.
    expect(tables).not.toMatch(/^import/m);
  });

  test("tests the route with values that the fields accept", () => {
    const text = generate([order]).get(
      "src/app/api/admin/purchase-orders/route.test.ts",
    );

    expect(text).toContain('const valid = {"code":"Sam","total":0.5};');
    expect(text).toContain("{ ...valid, code: undefined }");
  });

  test("links each page in the navigation of its readers", () => {
    const vendor = { ...order, name: "vendor", plural: "vendors" };
    const pages = generate([order, { ...vendor, access: "customer" }]).get(
      "src/generated/pages.ts",
    );

    expect(pages).toMatch(
      /EMPLOYEE_PAGES.*"\/admin\/purchase-orders","label":"Purchase orders"/,
    );
    expect(pages).toMatch(/CUSTOMER_PAGES.*"\/vendors","label":"Vendors"/);
  });

  test("refuses a table that already exists", () => {
    const message = 'the table "purchase_orders" already exists';

    expect(() => generate([order], ["purchase_orders"])).toThrow(message);
    expect(() => generate([order, { ...order, name: "buy" }])).toThrow(message);
  });
});
