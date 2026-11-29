/**
 * Strict LL(1) boolean expression parser, canonicalizer, and evaluator for Plugin Features
 * (PRFC-0039). Zero backtracking, O(n) time, strict lexical isolation between operators and
 * identifiers/values.
 */

export type FeatureExpr =
  | { readonly op: "and"; readonly args: readonly FeatureExpr[] }
  | { readonly op: "or"; readonly args: readonly FeatureExpr[] }
  | { readonly op: "not"; readonly arg: FeatureExpr }
  | { readonly op: "partition"; readonly ns: string; readonly value: string }
  | { readonly op: "additive"; readonly name: string };

export class FeatureExprError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FeatureExprError";
  }
}

export const FEATURE_EXPR_MAX_LENGTH = 256;
export const FEATURE_EXPR_MAX_NODES = 32;
export const FEATURE_EXPR_MAX_DEPTH = 8;

export const NS_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
export const VALUE_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const IDENT_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;
export const RESERVED_WORDS = new Set(["and", "or", "not", "true", "false"]);

type Token =
  | { kind: "&&" | "||" | "!" | "(" | ")"; pos: number }
  | { kind: "partition"; ns: string; value: string; pos: number }
  | { kind: "ident"; name: string; pos: number }
  | { kind: "eof"; pos: number };

const OP_CHARS = new Set(["&", "|", "!", "(", ")", ":"]);

function isWhitespace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

function tokenize(input: string): Token[] {
  if (input.length === 0 || input.trim().length === 0) {
    throw new FeatureExprError("FeatureExpr cannot be empty");
  }
  if (input.length > FEATURE_EXPR_MAX_LENGTH) {
    throw new FeatureExprError(
      `FeatureExpr exceeds maximum length of ${FEATURE_EXPR_MAX_LENGTH} characters`,
    );
  }
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i]!;
    if (isWhitespace(ch)) {
      i += 1;
      continue;
    }
    if (ch === "(" || ch === ")" || ch === "!") {
      tokens.push({ kind: ch, pos: i });
      i += 1;
      continue;
    }
    if (ch === "&") {
      if (input[i + 1] === "&") {
        tokens.push({ kind: "&&", pos: i });
        i += 2;
        continue;
      }
      throw new FeatureExprError(`Unexpected single '&' at position ${i}; use '&&'`);
    }
    if (ch === "|") {
      if (input[i + 1] === "|") {
        tokens.push({ kind: "||", pos: i });
        i += 2;
        continue;
      }
      throw new FeatureExprError(`Unexpected single '|' at position ${i}; use '||'`);
    }
    if (ch === ":") {
      throw new FeatureExprError(`Unexpected ':' without namespace at position ${i}`);
    }

    const start = i;
    while (i < input.length && !isWhitespace(input[i]!) && !OP_CHARS.has(input[i]!)) {
      i += 1;
    }
    const word = input.slice(start, i);
    if (input[i] === ":") {
      // Partition atom: NS ":" VALUE (no whitespace around ':')
      if (RESERVED_WORDS.has(word) || !NS_PATTERN.test(word)) {
        throw new FeatureExprError(`Invalid partition namespace '${word}' at position ${start}`);
      }
      i += 1; // consume ':'
      if (i >= input.length || isWhitespace(input[i]!) || OP_CHARS.has(input[i]!)) {
        throw new FeatureExprError(`Missing partition value after '${word}:' at position ${i}`);
      }
      const valStart = i;
      while (i < input.length && !isWhitespace(input[i]!) && !OP_CHARS.has(input[i]!)) {
        i += 1;
      }
      const val = input.slice(valStart, i);
      if (input[i] === ":") {
        throw new FeatureExprError(`Unexpected extra ':' in '${word}:${val}:' at position ${i}`);
      }
      if (!VALUE_PATTERN.test(val)) {
        throw new FeatureExprError(`Invalid partition value '${val}' at position ${valStart}`);
      }
      tokens.push({ kind: "partition", ns: word, value: val, pos: start });
      continue;
    }

    if (RESERVED_WORDS.has(word)) {
      const hint =
        word === "and"
          ? "; use '&&'"
          : word === "or"
            ? "; use '||'"
            : word === "not"
              ? "; use '!'"
              : "";
      throw new FeatureExprError(`Reserved word '${word}' is not allowed at position ${start}${hint}`);
    }
    if (!IDENT_PATTERN.test(word)) {
      throw new FeatureExprError(`Invalid identifier '${word}' at position ${start}`);
    }
    tokens.push({ kind: "ident", name: word, pos: start });
  }
  tokens.push({ kind: "eof", pos: input.length });
  return tokens;
}

/**
 * Parses a FeatureExpr string (or an array of strings implicitly joined by `&&`) into an AST.
 */
export function parseFeatureExpr(input: string | readonly string[]): FeatureExpr {
  if (Array.isArray(input)) {
    if (input.length === 0) {
      throw new FeatureExprError("FeatureExpr array cannot be empty");
    }
    const parts = input.map((item) => parseFeatureExpr(item));
    if (parts.length === 1) return parts[0]!;
    const flat: FeatureExpr[] = [];
    for (const p of parts) {
      if (p.op === "and") flat.push(...p.args);
      else flat.push(p);
    }
    return { op: "and", args: flat };
  }
  const tokens = tokenize(input as string);
  let pos = 0;
  let nodes = 0;
  let depth = 0;

  const peek = () => tokens[pos]!;
  const bump = () => tokens[pos++]!;
  const countNode = () => {
    nodes += 1;
    if (nodes > FEATURE_EXPR_MAX_NODES) {
      throw new FeatureExprError(`FeatureExpr exceeds maximum of ${FEATURE_EXPR_MAX_NODES} AST nodes`);
    }
  };

  function parseOr(): FeatureExpr {
    const args: FeatureExpr[] = [parseAnd()];
    while (peek().kind === "||") {
      bump();
      args.push(parseAnd());
    }
    if (args.length === 1) return args[0]!;
    countNode();
    return { op: "or", args };
  }

  function parseAnd(): FeatureExpr {
    const args: FeatureExpr[] = [parseUnary()];
    while (peek().kind === "&&") {
      bump();
      args.push(parseUnary());
    }
    if (args.length === 1) return args[0]!;
    countNode();
    return { op: "and", args };
  }

  function parseUnary(): FeatureExpr {
    if (peek().kind === "!") {
      const bang = bump();
      if (peek().kind === "!") {
        throw new FeatureExprError(`Double negation '!!' is forbidden at position ${bang.pos}`);
      }
      const arg = parsePrimary();
      countNode();
      return { op: "not", arg };
    }
    return parsePrimary();
  }

  function parsePrimary(): FeatureExpr {
    const tok = peek();
    if (tok.kind === "(") {
      bump();
      depth += 1;
      if (depth > FEATURE_EXPR_MAX_DEPTH) {
        throw new FeatureExprError(
          `FeatureExpr exceeds maximum nesting depth of ${FEATURE_EXPR_MAX_DEPTH}`,
        );
      }
      if (peek().kind === ")") {
        throw new FeatureExprError(`Empty parentheses '()' at position ${tok.pos}`);
      }
      const inner = parseOr();
      if (peek().kind !== ")") {
        throw new FeatureExprError(`Unclosed '(' from position ${tok.pos}`);
      }
      bump();
      depth -= 1;
      return inner;
    }
    if (tok.kind === "partition") {
      bump();
      countNode();
      return { op: "partition", ns: tok.ns, value: tok.value };
    }
    if (tok.kind === "ident") {
      bump();
      countNode();
      return { op: "additive", name: tok.name };
    }
    throw new FeatureExprError(`Unexpected token '${tok.kind}' at position ${tok.pos}`);
  }

  const ast = parseOr();
  if (peek().kind !== "eof") {
    const extra = peek();
    throw new FeatureExprError(`Unexpected trailing token '${extra.kind}' at position ${extra.pos}`);
  }
  return ast;
}

/** Formats an AST into its canonical single-line string representation. */
export function formatFeatureExpr(expr: FeatureExpr): string {
  switch (expr.op) {
    case "partition":
      return `${expr.ns}:${expr.value}`;
    case "additive":
      return expr.name;
    case "not": {
      const inner = formatFeatureExpr(expr.arg);
      return expr.arg.op === "and" || expr.arg.op === "or" ? `!(${inner})` : `!${inner}`;
    }
    case "and":
      return expr.args
        .map((a) => (a.op === "or" ? `(${formatFeatureExpr(a)})` : formatFeatureExpr(a)))
        .join(" && ");
    case "or":
      return expr.args.map((a) => formatFeatureExpr(a)).join(" || ");
  }
}

export interface FeatureEvalEnv {
  /** Additive features currently enabled on this package. */
  readonly enabledFeatures: ReadonlySet<string>;
  /** Evaluates a partition classifier `(ns, value)`. Unknown namespaces MUST return false. */
  checkPartition(ns: string, value: string): boolean | Promise<boolean>;
}

/** Short-circuit async evaluation of a parsed FeatureExpr. */
export async function evaluateFeatureExpr(
  expr: FeatureExpr,
  env: FeatureEvalEnv,
): Promise<boolean> {
  switch (expr.op) {
    case "additive":
      return env.enabledFeatures.has(expr.name);
    case "partition":
      return Boolean(await env.checkPartition(expr.ns, expr.value));
    case "not":
      return !(await evaluateFeatureExpr(expr.arg, env));
    case "and":
      for (const arg of expr.args) {
        if (!(await evaluateFeatureExpr(arg, env))) return false;
      }
      return true;
    case "or":
      for (const arg of expr.args) {
        if (await evaluateFeatureExpr(arg, env)) return true;
      }
      return false;
  }
}

/** Collects every partition `(ns, value)` and additive feature name referenced by `expr`. */
export function collectFeatureExprRefs(expr: FeatureExpr): {
  partitions: Array<{ ns: string; value: string }>;
  additives: string[];
} {
  const partitions: Array<{ ns: string; value: string }> = [];
  const additives: string[] = [];
  const walk = (node: FeatureExpr) => {
    if (node.op === "partition") partitions.push({ ns: node.ns, value: node.value });
    else if (node.op === "additive") additives.push(node.name);
    else if (node.op === "not") walk(node.arg);
    else for (const child of node.args) walk(child);
  };
  walk(expr);
  return { partitions, additives };
}

/**
 * Validates one flat market discovery tag (PRFC-0039): either a closed visibility word
 * (`"internal"`) or a flat `ns:value` atomic tag. Boolean FeatureExpr operators are forbidden.
 */
export const MARKET_SYSTEM_TAGS = new Set(["internal"]);

export function isValidMarketTag(tag: string): boolean {
  if (MARKET_SYSTEM_TAGS.has(tag)) return true;
  if (/[&|!()\s]/.test(tag)) return false;
  const parts = tag.split(":");
  if (parts.length !== 2) return false;
  return (
    !RESERVED_WORDS.has(parts[0]!) &&
    NS_PATTERN.test(parts[0]!) &&
    VALUE_PATTERN.test(parts[1]!)
  );
}
