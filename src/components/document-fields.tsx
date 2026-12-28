import { Badge } from "@/components/ui/badge";

type DocumentFieldsProps = {
  /** A document's record, such as an invoice's. */
  data: Record<string, unknown>;
  /** How sure the model was of each field, from 0 to 1. */
  confidence: Record<string, number>;
  /** The fields someone should check. */
  review: string[];
};

/** A document's fields, with a Check badge on each one to review. */
export function DocumentFields({
  data,
  confidence,
  review,
}: DocumentFieldsProps) {
  return (
    <dl className="grid grid-cols-[minmax(72px,auto)_minmax(0,1fr)_auto] gap-x-3 text-[15px] sm:grid-cols-[minmax(120px,auto)_minmax(0,1fr)_auto]">
      {Object.entries(data).map(([field, value]) => (
        <div
          key={field}
          className="col-span-full grid grid-cols-subgrid items-start border-t py-2.5"
        >
          <dt className="text-muted-foreground">{fieldLabel(field)}</dt>
          <dd className="wrap-anywhere tabular-nums only-of-type:col-span-2">
            <FieldValue field={field} value={value} />
          </dd>
          {review.includes(field) && (
            <dd>
              <Badge
                title={confidenceTitle(confidence[field])}
                className="h-5.5 bg-chat-accent/10 font-semibold text-chat-accent"
              >
                Check
                {confidence[field] !== undefined && (
                  <span className="sr-only">
                    , confidence {percent(confidence[field])}
                  </span>
                )}
              </Badge>
            </dd>
          )}
        </div>
      ))}
    </dl>
  );
}

function FieldValue({ field, value }: { field: string; value: unknown }) {
  if (Array.isArray(value)) {
    const items = value
      .map((item) => formatValue(field, item))
      .filter((item) => item !== "");
    if (items.length > 0) {
      // Records are long lines with their own separators; texts get bullets.
      const records = value.some((item) => typeof item === "object");
      return (
        <ul className={records ? "flex flex-col gap-1.5" : "list-disc pl-4.5"}>
          {items.map((item, index) => (
            <li key={index}>{item}</li>
          ))}
        </ul>
      );
    }
  } else {
    const text = formatValue(field, value);
    if (text !== "") return text;
  }
  return <span className="text-muted-foreground">Not stated</span>;
}

/** "Due date" from `dueDate`. */
export function fieldLabel(field: string): string {
  return capitalize(field.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`));
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function confidenceTitle(confidence?: number): string | undefined {
  return confidence === undefined
    ? undefined
    : `Confidence ${percent(confidence)}`;
}

function percent(confidence: number): string {
  return `${Math.round(confidence * 100)}%`;
}

// Our own words for a choice, which are lowercase. Any other text is the
// document's, and stays as written.
const CHOICES = new Set(["intent", "urgency", "workplace", "period"]);

const MONEY = new Set(["unitPrice", "amount", "subtotal", "tax", "total"]);

const moneyFormat = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  // A unit price can be a fraction of a cent.
  maximumFractionDigits: 4,
});

// 52,000 and 24.50.
const numberFormat = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
  trailingZeroDisplay: "stripIfInteger",
});

/** One line of text for a value, empty when the document doesn't state it. */
function formatValue(field: string, value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") {
    return (MONEY.has(field) ? moneyFormat : numberFormat).format(value);
  }
  if (typeof value === "object") {
    return formatRecord(value as Record<string, unknown>);
  }
  const text = String(value).trim();
  return CHOICES.has(field) ? capitalize(text) : text;
}

function formatRecord(record: Record<string, unknown>): string {
  const part = (field: string) => formatValue(field, record[field]);
  // An invoice's line: "Freight · 1 × 180.00 · 180.00".
  if ("unitPrice" in record) {
    const price = [part("quantity"), part("unitPrice")].filter(Boolean);
    return [part("description"), price.join(" × "), part("amount")]
      .filter(Boolean)
      .join(" · ");
  }
  // A field of a letter: "Account: 20418".
  if ("name" in record && "value" in record) {
    return [part("name"), part("value")].filter(Boolean).join(": ");
  }
  // Any other, such as a salary: "Min 52,000 · Max 60,000 · Currency USD".
  return Object.keys(record)
    .filter((field) => part(field) !== "")
    .map((field) => `${fieldLabel(field)} ${part(field)}`)
    .join(" · ");
}
