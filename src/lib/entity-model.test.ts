import { describe, expect, test } from "vitest";

import { EntitySchema } from "./entity-model";

const vendor = {
  name: "vendor",
  plural: "vendors",
  label: "Vendor",
  access: "employee",
  fields: [{ name: "name", type: "text", required: true }],
};

/** The messages for a vendor with these changes; none when it is accepted. */
const refused = (changes: Record<string, unknown>) =>
  EntitySchema.safeParse({ ...vendor, ...changes }).error?.issues.map(
    ({ message }) => message,
  ) ?? [];

const withField = (field: Record<string, unknown>) =>
  refused({ fields: [...vendor.fields, field] });

describe("EntitySchema", () => {
  test("accepts every type of field", () => {
    expect(
      refused({
        fields: [
          ...vendor.fields,
          { name: "notes", type: "text", multiline: true, max: 2000 },
          { name: "email", type: "email" },
          { name: "dockDoors", type: "number", max: 40, default: 1 },
          { name: "kind", type: "choice", options: ["A", "B"], default: "B" },
        ],
      }),
    ).toEqual([]);
  });

  test("refuses an entity without a required field", () => {
    const message = "At least one field must be required.";

    expect(refused({ fields: [] })).toEqual([message]);
    expect(refused({ fields: [{ name: "name", type: "text" }] })).toEqual([
      message,
    ]);
  });

  test("refuses two fields with one name", () => {
    expect(withField({ name: "name", type: "email" })).toEqual([
      'Two fields are named "name".',
    ]);
  });

  test("refuses a default that the field wouldn't accept", () => {
    const kind = { name: "kind", type: "choice", options: ["A", "B"] };

    expect(withField({ ...kind, default: "C" })).toEqual([
      "The default must be one of the options.",
    ]);
    expect(withField({ ...kind, required: true, default: "A" })).toEqual([
      "A required field can't have a default.",
    ]);
    expect(
      withField({ name: "doors", type: "number", max: 1, default: 2 }),
    ).toEqual(["The default is above the max."]);
    expect(
      withField({ name: "code", type: "text", max: 1, default: "ab" }),
    ).toEqual(["The default is longer than the max."]);
  });

  test("refuses names that the generated code can't use", () => {
    expect(refused({ name: "vendors" })).toEqual([
      "The plural must differ from the name.",
    ]);
    expect(refused({ name: "tables" })).toHaveLength(1);
    expect(refused({ name: "ven-dor" })).toHaveLength(1);
    expect(withField({ name: "createdAt", type: "text" })).toEqual([
      'Every entity already has "createdAt".',
    ]);
  });

  test("refuses a setting that the type doesn't have", () => {
    expect(withField({ name: "email", type: "email", max: 5 })).toHaveLength(1);
    expect(refused({ when: "always" })).toHaveLength(1);
  });
});
