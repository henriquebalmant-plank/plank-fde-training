// Used by /pre-deploy. Loads .env.local (if present) into process.env, reads
// the variable names from .env.example, and reports which are missing.
// In .env.example, an uncommented `NAME=` line is required; a commented
// `# NAME=` line is optional (for example, set only by Vercel).
import { existsSync, readFileSync } from "node:fs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const required = [];
const optional = [];
for (const line of readFileSync(".env.example", "utf8").split("\n")) {
  const req = line.match(/^([A-Z][A-Z0-9_]*)=/);
  const opt = line.match(/^#\s*([A-Z][A-Z0-9_]*)=/);
  if (req) required.push(req[1]);
  else if (opt) optional.push(opt[1]);
}

const isSet = (name) => Boolean(process.env[name]);
const missing = required.filter((name) => !isSet(name));

console.log(
  `required: ${required.length ? required.map((n) => `${n}=${isSet(n) ? "set" : "MISSING"}`).join(", ") : "none"}`,
);
console.log(
  `optional: ${optional.length ? optional.map((n) => `${n}=${isSet(n) ? "set" : "unset"}`).join(", ") : "none"}`,
);
console.log(
  missing.length
    ? `RESULT: FAIL, missing ${missing.join(", ")}`
    : "RESULT: PASS",
);
process.exitCode = missing.length ? 1 : 0;
