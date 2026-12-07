#!/usr/bin/env node
/**
 * AI-friendly static contract checker & CSS Module type generator for migrated plugin/domain web
 * directories (e.g. `node scripts/check-plugin-ui.mjs plugins/task-manager/src/web`).
 *
 * Uses existing workspace AST engines (LightningCSS + TypeScript) — zero hand-rolled parsers:
 * 1. Emits exact typed `*.module.css.d.ts` into `.cache/css-types/` (gitignored, picked up via
 *    `tsconfig.json` `rootDirs`) so `tsc --noEmit` enforces exact keys under
 *    `noUncheckedIndexedAccess` with zero committed `.d.ts` files.
 * 2. Detects unused & undeclared CSS Module classes across `.module.css` <-> `.tsx`.
 * 3. Validates every `var(--ui-*)` against `packages/ui/src/tokens.ts` (`TOKEN_NAMES`), suggesting
 *    the 3 closest valid tokens on typo (Fix-in-Error for 1-round AI convergence).
 * 4. Blocks hardcoded colors (hex/rgb/oklch), raw transition durations (ms/s), raw `z-index`,
 *    `!important`, manual `@layer`, `@media` viewport breakpoints (use `@container`), and unscoped
 *    bare element/universal selectors.
 * 5. Blocks raw Tailwind `className="..."` / `bodyClassName="..."` strings and private
 *    `@prismshadow/penguin-ui/src/...` imports in migrated TSX files.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CACHE_ROOT = path.join(REPO_ROOT, ".cache", "css-types");

// Resolve LightningCSS via Vite's existing workspace dependency (zero extra package install)
const requireFromGallery = createRequire(path.join(REPO_ROOT, "packages/ui-gallery/package.json"));
const requireFromVite = createRequire(requireFromGallery.resolve("vite"));
const lightningcss = requireFromVite("lightningcss");

// Load canonical `--ui-*` token set from packages/ui/src/themes/modern/tokens.css (Base Pack)
const BASE_TOKENS_CSS = path.join(REPO_ROOT, "packages/ui/src/themes/modern/tokens.css");
const VALID_UI_TOKENS = new Set();
const baseAst = lightningcss.transform({
  filename: BASE_TOKENS_CSS,
  code: Buffer.from(readFileSync(BASE_TOKENS_CSS)),
  visitor: {
    Declaration(decl) {
      if (decl.property === "custom" && decl.value.name.startsWith("--ui-")) {
        VALID_UI_TOKENS.add(decl.value.name);
      }
    },
  },
});
void baseAst;

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i]);
  for (let j = 1; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}

function closestTokens(name, limit = 3) {
  return [...VALID_UI_TOKENS]
    .map((t) => [t, levenshtein(name, t)])
    .sort((a, b) => a[1] - b[1])
    .slice(0, limit)
    .map(([t]) => t);
}

function walkFiles(dir, exts) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, exts));
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out.sort();
}

const args = process.argv.slice(2);
const targets = args.filter((a) => !a.startsWith("--"));
if (targets.length === 0) {
  console.error("Usage: node scripts/check-plugin-ui.mjs <dir> [dir2 ...]");
  process.exit(2);
}

/** @type {Array<{ file: string; line: number; rule: string; message: string; fix: string }>} */
const findings = [];
const rel = (abs) => path.relative(REPO_ROOT, abs).split(path.sep).join("/");

// Map cssAbs -> Set<string> of exported class names
const cssExports = new Map();
// Map cssAbs -> Set<string> of class names referenced by TSX
const cssUsed = new Map();

function checkCssFile(cssAbs) {
  const raw = readFileSync(cssAbs);
  const text = raw.toString("utf8");
  const file = rel(cssAbs);

  // Use LightningCSS visitor AST for deterministic structural checks (no regex over CSS!)
  const res = lightningcss.transform({
    filename: cssAbs,
    code: raw,
    cssModules: true,
    visitor: {
      Rule: {
        "layer-block"(rule) {
          findings.push({
            file,
            line: rule.value.loc.line,
            rule: "penguin/no-manual-layer",
            message: "Do not write `@layer` manually inside a plugin CSS Module.",
            fix: "Remove `@layer`; the host bundler and plugin JIT compiler wrap it into `@layer plugin` automatically.",
          });
        },
        "layer-statement"(rule) {
          findings.push({
            file,
            line: rule.value.loc.line,
            rule: "penguin/no-manual-layer",
            message: "Do not declare `@layer` order manually inside a plugin CSS Module.",
            fix: "Remove the `@layer` statement; the host injects the canonical layer order automatically.",
          });
        },
        media(rule) {
          findings.push({
            file,
            line: rule.value.loc.line,
            rule: "penguin/prefer-container-query",
            message: "Avoid `@media` viewport breakpoints inside modular plugins.",
            fix: "Set `container-type: inline-size` on the plugin root and use `@container (min-width: ...)` so the plugin adapts to docks, modals, and full pages.",
          });
        },
        style(rule) {
          for (const sel of rule.value.selectors) {
            const hasLocalClass = sel.some((comp) => comp.type === "class");
            if (!hasLocalClass) {
              findings.push({
                file,
                line: rule.value.loc.line,
                rule: "penguin/no-unscoped-global",
                message: "Selector has no scoped CSS Module class and would leak globally.",
                fix: "Attach rules to a semantic local class (e.g. `.row`, `.actionBtn`) instead of bare element or `*` selectors.",
              });
            }
          }
          for (const decl of rule.value.declarations.importantDeclarations ?? []) {
            findings.push({
              file,
              line: rule.value.loc.line,
              rule: "penguin/no-important",
              message: `Avoid \`!important\` on \`${decl.property}\`.`,
              fix: "Use `data-*` state attributes or semantic props instead of `!important`.",
            });
          }
        },
      },
      Color(color) {
        const isTransparent = color.type === "rgb" && color.r === 0 && color.g === 0 && color.b === 0 && color.alpha === 0;
        if (color.type !== "currentcolor" && !isTransparent) {
          findings.push({
            file,
            line: 1,
            rule: "penguin/no-hardcoded-color",
            message: `Hardcoded color (${color.type}) breaks themes and dark mode.`,
            fix: "Use a semantic `--ui-*` token (e.g. `var(--ui-fg)`, `var(--ui-surface-muted)`, `var(--ui-line-muted)`).",
          });
        }
      },
      Declaration(decl) {
        if (decl.property === "z-index" && decl.value?.type === "integer") {
          findings.push({
            file,
            line: 1,
            rule: "penguin/no-raw-z-index",
            message: `Hardcoded \`z-index: ${decl.value.value}\` bypasses the host layer scale.`,
            fix: "Use host overlay components (`Modal`, `Dropdown`, `ContextMenu`) or `layers.css` tokens.",
          });
        }
        if (
          (decl.property === "transition" || decl.property === "transition-duration") &&
          Array.isArray(decl.value)
        ) {
          for (const item of decl.value) {
            const dur = item.duration ?? item;
            if (dur && (dur.type === "milliseconds" || dur.type === "seconds") && dur.value > 0) {
              findings.push({
                file,
                line: 1,
                rule: "penguin/no-raw-duration",
                message: `Hardcoded transition duration (${dur.value}${dur.type === "milliseconds" ? "ms" : "s"}).`,
                fix: "Use `var(--ui-dur-fast)`, `var(--ui-dur-base)`, or `var(--ui-dur-slow)` so motion follows theme pacing.",
              });
            }
          }
        }
      },
      Variable(v) {
        const name = v.name.ident;
        if (name.startsWith("--ui-") && !VALID_UI_TOKENS.has(name)) {
          const suggestions = closestTokens(name).join(", ");
          findings.push({
            file,
            line: 1,
            rule: "penguin/valid-ui-token",
            message: `Unknown UI token \`${name}\`.`,
            fix: `Closest valid tokens: ${suggestions}`,
          });
        }
      },
    },
  });

  const exported = new Set(Object.keys(res.exports ?? {}));
  cssExports.set(cssAbs, exported);
  cssUsed.set(cssAbs, new Set());

  // Generate gitignored exact typed .d.ts into .cache/css-types/<rel>.d.ts
  const dtsPath = path.join(CACHE_ROOT, `${file}.d.ts`);
  mkdirSync(path.dirname(dtsPath), { recursive: true });
  const dts = [
    `// Auto-generated by scripts/check-plugin-ui.mjs from ${file}`,
    "declare const styles: {",
    ...[...exported].sort().map((k) => `  readonly ${k}: string;`),
    "};",
    "export default styles;",
    "",
  ].join("\n");
  writeFileSync(dtsPath, dts);

  // Also ensure no stale committed .module.css.d.ts next to source!
  if (existsSync(`${cssAbs}.d.ts`)) {
    findings.push({
      file: `${file}.d.ts`,
      line: 1,
      rule: "penguin/no-committed-css-dts",
      message: "Do not commit `.module.css.d.ts` files beside source.",
      fix: "Delete this file; `.cache/css-types/` supplies exact types automatically via `tsconfig.json` `rootDirs`.",
    });
  }
  void text;
}

function checkTsxFile(tsxAbs) {
  const sourceText = readFileSync(tsxAbs, "utf8");
  const sf = ts.createSourceFile(tsxAbs, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const file = rel(tsxAbs);
  const lineOf = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

  // Track default import identifiers pointing to *.module.css
  /** @type {Map<string, string>} */
  const cssModuleBindings = new Map();

  function visit(node) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text;
      if (spec.startsWith("@prismshadow/penguin-ui/src/") || spec.includes("packages/ui/src/")) {
        findings.push({
          file,
          line: lineOf(node),
          rule: "penguin/no-private-ui-import",
          message: `Private UI import \`${spec}\` breaks zero-recompile upgrade ABI.`,
          fix: 'Import from the public `@prismshadow/penguin-ui` entry.',
        });
      }
      if (spec.endsWith(".module.css")) {
        const resolved = path.resolve(path.dirname(tsxAbs), spec);
        const defName = node.importClause?.name?.text;
        if (defName) cssModuleBindings.set(defName, resolved);
      }
    }

    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      cssModuleBindings.has(node.expression.text)
    ) {
      const cssAbs = cssModuleBindings.get(node.expression.text);
      const prop = node.name.text;
      const exported = cssExports.get(cssAbs);
      const used = cssUsed.get(cssAbs);
      if (used) used.add(prop);
      if (exported && !exported.has(prop)) {
        const closest = [...exported]
          .map((c) => [c, levenshtein(prop, c)])
          .sort((a, b) => a[1] - b[1])
          .slice(0, 3)
          .map(([c]) => `styles.${c}`)
          .join(", ");
        findings.push({
          file,
          line: lineOf(node),
          rule: "penguin/no-undeclared-css-class",
          message: `Class \`${prop}\` does not exist in \`${rel(cssAbs)}\`.`,
          fix: closest ? `Closest classes: ${closest}` : "Define the class in the CSS Module.",
        });
      }
    }

    if (ts.isJsxAttribute(node)) {
      const attrName = node.name.getText(sf);
      if (attrName === "className" || attrName === "bodyClassName") {
        const init = node.initializer;
        if (init && ts.isStringLiteral(init) && init.text.trim() !== "") {
          findings.push({
            file,
            line: lineOf(node),
            rule: "penguin/no-raw-tailwind-class",
            message: `Raw ${attrName}="${init.text}" is disallowed in Tailwind-free plugins.`,
            fix: "Replace with `@prismshadow/penguin-ui` primitives (`<Stack>`, `<Inline>`, `<Text>`) or a scoped `styles.*` class.",
          });
        } else if (init && ts.isJsxExpression(init) && init.expression) {
          const expr = init.expression;
          if (ts.isStringLiteral(expr) && expr.text.trim() !== "") {
            findings.push({
              file,
              line: lineOf(node),
              rule: "penguin/no-raw-tailwind-class",
              message: `Raw ${attrName}={"${expr.text}"} is disallowed in Tailwind-free plugins.`,
              fix: "Replace with `@prismshadow/penguin-ui` primitives or `styles.*`.",
            });
          } else if (ts.isTemplateExpression(expr)) {
            const rawSpans = [
              expr.head.text,
              ...expr.templateSpans.map((sp) => sp.literal.text),
            ]
              .map((t) => t.trim())
              .filter(Boolean);
            if (rawSpans.length > 0) {
              findings.push({
                file,
                line: lineOf(node),
                rule: "penguin/no-raw-tailwind-class",
                message: `Raw static class text (${rawSpans.join(" ")}) inside template ${attrName}.`,
                fix: "Compose only `styles.*` bindings or use `data-*` attributes instead of utility strings.",
              });
            }
          }
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sf);
}

for (const target of targets) {
  const abs = path.resolve(REPO_ROOT, target);
  for (const cssFile of walkFiles(abs, [".module.css"])) checkCssFile(cssFile);
  for (const tsxFile of walkFiles(abs, [".ts", ".tsx"])) checkTsxFile(tsxFile);
}

// Check unused CSS classes across all scanned CSS Modules
for (const [cssAbs, exported] of cssExports) {
  const used = cssUsed.get(cssAbs) ?? new Set();
  for (const cls of [...exported].sort()) {
    if (!used.has(cls)) {
      findings.push({
        file: rel(cssAbs),
        line: 1,
        rule: "penguin/no-unused-css-class",
        message: `CSS Module class \`.${cls}\` is never referenced by any TSX file.`,
        fix: `Delete \`.${cls}\` from \`${rel(cssAbs)}\` or reference \`styles.${cls}\`.`,
      });
    }
  }
}

if (findings.length === 0) {
  const totalClasses = [...cssExports.values()].reduce((n, s) => n + s.size, 0);
  console.log(
    `[check-plugin-ui] PASS: 0 findings across ${targets.join(", ")} (${totalClasses} CSS Module classes verified, types emitted to .cache/css-types/)`,
  );
  process.exit(0);
}

for (const f of findings) {
  console.error(`${f.file}:${f.line} [${f.rule}] ${f.message}\n  Fix: ${f.fix}`);
}
console.error(`\n[check-plugin-ui] FAIL: ${findings.length} finding(s)`);
process.exit(1);
