// What a description of an entity may say: one file per kind of record in
// content/entities/, which src/lib/entity-generator.ts turns into its table,
// module, route, page and test. A description only declares. Anything irregular
// belongs in the generator. cli/generate.ts loads this as plain Node.
import { z } from "zod";

/** A name in code: "vendor", or "purchaseOrder" for one of two words. */
const name = z
  .string()
  .regex(/^[a-z]+([A-Z][a-z]+)*$/, "Write the name like this: purchaseOrder.");

const base = { name, required: z.boolean().optional() };

/** The most characters a field may allow, so that a body stays small. */
const MAX_LENGTH = 5000;

export const FieldSchema = z.discriminatedUnion("type", [
  z.strictObject({
    ...base,
    type: z.literal("text"),
    /** The most characters. The generator sets a limit when this is absent. */
    max: z.number().int().min(1).max(MAX_LENGTH).optional(),
    multiline: z.boolean().optional(),
    default: z.string().trim().min(1).optional(),
  }),
  z.strictObject({ ...base, type: z.literal("email") }),
  z.strictObject({
    ...base,
    type: z.literal("number"),
    /** The largest value. */
    max: z.number().optional(),
    default: z.number().optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("choice"),
    options: z.array(z.string().trim().min(1).max(100)).min(1),
    default: z.string().optional(),
  }),
]);

/** Columns that the generator adds to every table. */
const ADDED = ["id", "seq", "createdAt"];

/** Modules in src/generated/ that aren't an entity's. */
const INDEXES = ["tables", "pages"];

const repeated = (values: readonly string[]) =>
  values.find((value, index) => values.indexOf(value) !== index);

export const EntitySchema = z
  .strictObject({
    name: name.refine((value) => !INDEXES.includes(value), {
      error: "This name is taken by an index of the generated files.",
    }),
    plural: name,
    /** One of them, as a person reads it: "Purchase order". */
    label: z
      .string()
      .regex(/^[A-Z][A-Za-z0-9]*( [A-Za-z0-9]+)*$/, "Use letters and digits."),
    /** Who it is for, which decides where its page and API go. */
    access: z.enum(["employee", "customer"]),
    fields: z.array(FieldSchema),
  })
  .superRefine(({ name, plural, fields }, context) => {
    const refuse = (path: (string | number)[], message: string) =>
      context.addIssue({ code: "custom", path, message });

    if (name === plural) {
      refuse(["plural"], "The plural must differ from the name.");
    }
    if (!fields.some(({ required }) => required)) {
      refuse(["fields"], "At least one field must be required.");
    }
    const twice = repeated(fields.map((field) => field.name));
    if (twice) refuse(["fields"], `Two fields are named "${twice}".`);

    fields.forEach((field, index) => {
      const at = (key: string) => ["fields", index, key];
      if (ADDED.includes(field.name)) {
        refuse(at("name"), `Every entity already has "${field.name}".`);
      }
      if (field.type === "email") return;
      if (field.required && field.default !== undefined) {
        refuse(at("default"), "A required field can't have a default.");
      }
      if (field.type === "choice") {
        const option = repeated(field.options);
        if (option) refuse(at("options"), `"${option}" is there twice.`);
        if (
          field.default !== undefined &&
          !field.options.includes(field.default)
        ) {
          refuse(at("default"), "The default must be one of the options.");
        }
      }
      if (
        field.type === "number" &&
        field.max !== undefined &&
        field.default !== undefined &&
        field.default > field.max
      ) {
        refuse(at("default"), "The default is above the max.");
      }
      if (
        field.type === "text" &&
        field.max !== undefined &&
        field.default !== undefined &&
        field.default.length > field.max
      ) {
        refuse(at("default"), "The default is longer than the max.");
      }
    });
  });

export type Entity = z.infer<typeof EntitySchema>;
export type Field = z.infer<typeof FieldSchema>;
