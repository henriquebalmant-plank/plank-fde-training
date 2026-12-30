// A calculator tool: a tokenizer plus a recursive-descent parser, one function
// per precedence level, lowest first:
//
//   expression := term (("+" | "-") term)*
//   term       := unary (("*" | "/" | "%") unary)*
//   unary      := "-" unary | power
//   power      := primary ("^" unary)?        right-associative
//   primary    := number | "(" expression ")"
//
// `^` binds tighter than unary minus, as in mathematics: -2 ^ 2 is -4, and
// 2 ^ -1 is 0.5. `%` is the remainder with the dividend's sign, as in
// JavaScript: -7 % 3 is -1.
import { z } from "zod";
import { tool } from "../tool";

type Token =
  | { kind: "number"; value: number; at: number }
  | { kind: "operator"; value: string; at: number };

const OPERATORS = "+-*/%^()";

/** Longest expression accepted, in characters. */
export const MAX_LENGTH = 500;
/** Deepest nesting of parentheses and unary minus, so the parser can't overflow the stack. */
export const MAX_DEPTH = 100;

/** Splits an expression into numbers and operators, or throws. */
export function tokenize(expression: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < expression.length) {
    const char = expression[i];
    if (/\s/.test(char)) {
      i++;
    } else if (OPERATORS.includes(char)) {
      tokens.push({ kind: "operator", value: char, at: i });
      i++;
    } else {
      const number = /^(\d+(\.\d*)?|\.\d+)/.exec(expression.slice(i));
      if (!number) {
        throw new Error(
          `Can't read "${char}" at position ${i + 1}. Use numbers, + - * / % ^ and parentheses.`,
        );
      }
      tokens.push({ kind: "number", value: Number(number[0]), at: i });
      i += number[0].length;
    }
  }
  return tokens;
}

/** Evaluates an arithmetic expression, or throws an error that says why not. */
export function evaluate(expression: string): number {
  if (expression.length > MAX_LENGTH) {
    throw new Error(
      `The expression is longer than ${MAX_LENGTH} characters; split it into smaller calculations.`,
    );
  }
  const tokens = tokenize(expression);
  let position = 0;
  let depth = 0;
  const enter = () => {
    if (++depth > MAX_DEPTH) {
      throw new Error(
        `The expression nests deeper than ${MAX_DEPTH} levels; simplify it.`,
      );
    }
  };

  const peek = () => tokens[position];
  const isOperator = (value: string) => {
    const token = peek();
    return token?.kind === "operator" && token.value === value;
  };
  const describe = (token: Token | undefined) =>
    token
      ? `"${token.value}" at position ${token.at + 1}`
      : "the end of the expression";

  // Every intermediate value must be finite too: otherwise 1 / (1 / 0)
  // would quietly come out as 0.
  const finite = (value: number) => {
    if (!Number.isFinite(value)) {
      throw new Error(
        `The result is not a finite number (${value}), e.g. from dividing by zero.`,
      );
    }
    return value;
  };

  function parseExpression(): number {
    let value = parseTerm();
    while (isOperator("+") || isOperator("-")) {
      const operator = tokens[position++].value;
      const right = parseTerm();
      value = finite(operator === "+" ? value + right : value - right);
    }
    return value;
  }

  function parseTerm(): number {
    let value = parseUnary();
    while (isOperator("*") || isOperator("/") || isOperator("%")) {
      const operator = tokens[position++].value;
      const right = parseUnary();
      value = finite(
        operator === "*"
          ? value * right
          : operator === "/"
            ? value / right
            : value % right,
      );
    }
    return value;
  }

  function parseUnary(): number {
    if (isOperator("-")) {
      position++;
      enter();
      const value = -parseUnary();
      depth--;
      return value;
    }
    return parsePower();
  }

  function parsePower(): number {
    const base = parsePrimary();
    if (isOperator("^")) {
      position++;
      // The exponent is parsed at the unary level, so 2 ^ 3 ^ 2 is 2 ^ 9.
      enter();
      const exponent = parseUnary();
      depth--;
      return finite(base ** exponent);
    }
    return base;
  }

  function parsePrimary(): number {
    const token = peek();
    if (token?.kind === "number") {
      position++;
      return finite(token.value);
    }
    if (isOperator("(")) {
      position++;
      enter();
      const value = parseExpression();
      depth--;
      if (!isOperator(")")) {
        throw new Error(
          `Unbalanced parentheses: expected ")" but found ${describe(peek())}.`,
        );
      }
      position++;
      return value;
    }
    throw new Error(`Expected a number or "(" but found ${describe(token)}.`);
  }

  const value = parseExpression();
  if (position < tokens.length) {
    const extra = peek();
    throw new Error(
      extra.kind === "operator" && extra.value === ")"
        ? `Unbalanced parentheses: unexpected ")" at position ${extra.at + 1}.`
        : `Unexpected ${describe(extra)}; the expression should have ended.`,
    );
  }
  if (!Number.isFinite(value)) {
    throw new Error(
      `The result is not a finite number (${value}), e.g. from dividing by zero.`,
    );
  }
  return value;
}

export const calculator = tool({
  name: "calculator",
  access: "public",
  description:
    "Evaluates an arithmetic expression with floating-point arithmetic (0.1 + 0.2 gives 0.30000000000000004). Call it for any calculation, however simple, instead of working it out yourself. " +
    "Supports + - * / % (remainder), ^ (power, right-associative, binds tighter than unary minus) and parentheses. " +
    'Example: {"expression": "(1200 * 0.15) + 3 ^ 2"} returns "189".',
  input: z.object({
    expression: z
      .string()
      .max(MAX_LENGTH)
      .describe('The expression to evaluate, e.g. "(1200 * 0.15) + 3 ^ 2".'),
  }),
  async run({ expression }) {
    return String(evaluate(expression));
  },
});
