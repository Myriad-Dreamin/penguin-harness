/**
 * A plugin package's generated table, `ifaces.json` beside its `package.json`: what `gen-ifaces`
 * reads statically off the package's decorated classes — the manifest of every module (its
 * requires, provides, contributes and children) and the signature of every interface they name —
 * plus the `plugin` entry, the classes its default export lists. The host reads it without running
 * the package: the server's loader to boot a plugin's modules, the library to read what a plugin
 * carries for an Agent (./contributions.ts).
 *
 * What a package IS follows from its table (./kinds.ts), never from which directories it has.
 */
import fs from "node:fs";
import path from "node:path";
import { parseManifest } from "../kernel/manifest.js";
import type { ManifestTable } from "../kernel/module.js";
import type { IfaceTable } from "../kernel/sig.js";

/** The generated table a plugin package ships beside its package.json. */
export const IFACES_FILE = "ifaces.json";

/** The `plugin` entry of a package's table: the names its default export lists, read statically by the generator. */
export interface PluginDeclaration {
  modules: readonly string[];
  replaces: readonly string[];
}

/** One static dependency entry projected into `ifaces.json#deps` (PRFC-0039). */
export interface PluginTableDep {
  package: string;
  when?: string;
  features?: readonly string[];
}

/** One static additive/config feature entry projected into `ifaces.json#features` (PRFC-0039). */
export interface PluginTableFeature {
  kind: "additive" | "config";
  default?: boolean;
  title?: string;
  titleZh?: string;
  ifaces?: readonly string[];
}

/** A package's table, read and checked. */
export interface PluginTable {
  /** The `ifaces.json` it was read from. */
  file: string;
  ifaces: IfaceTable;
  manifests: ManifestTable;
  /** What the default export names: the modules added and the nodes stood in for. */
  plugin: PluginDeclaration;
  /** Additive / config features declared by this package (PRFC-0039). */
  features?: Readonly<Record<string, PluginTableFeature>>;
  /** Built-in PartitionFeature namespaces used in `deps[*].when` (PRFC-0039). */
  byFeature?: readonly string[];
  /** Conditional or unconditional plugin dependencies projected from `Deps` (PRFC-0039). */
  deps?: readonly PluginTableDep[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Reads the table of the package at `dir`. Null when the package has no `ifaces.json` (it was
 * never built); throws, naming the file, when the table will not read — not JSON, not the
 * generator's shape, a module manifest the kernel refuses.
 */
export function readPluginTable(dir: string): PluginTable | null {
  const file = path.join(dir, IFACES_FILE);
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  return parsePluginTable(text, file);
}

/**
 * Parses a raw `ifaces.json` text (either read from disk or fetched from an Index Server)
 * into a validated {@link PluginTable}.
 */
export function parsePluginTable(text: string, file: string): PluginTable {
  let table: {
    ifaces?: unknown;
    types?: unknown;
    modules?: unknown;
    plugin?: unknown;
    features?: unknown;
    byFeature?: unknown;
    deps?: unknown;
  };
  try {
    table = JSON.parse(text) as typeof table;
  } catch {
    throw new Error(`${file}: not valid JSON`);
  }
  if (
    !isRecord(table) ||
    !isRecord(table.ifaces) ||
    !isRecord(table.types) ||
    !isRecord(table.modules)
  ) {
    throw new Error(`${file}: expected { ifaces, types, modules } (gen-ifaces output)`);
  }
  const names = (v: unknown) => Array.isArray(v) && v.every((n) => typeof n === "string");
  const plugin = (table.plugin ?? {}) as { modules?: unknown; replaces?: unknown };
  if (!isRecord(plugin) || !names(plugin.modules ?? []) || !names(plugin.replaces ?? [])) {
    throw new Error(`${file}#plugin: expected { modules: [<name>, …], replaces: [<name>, …] }`);
  }
  const manifests: Record<string, ManifestTable[string]> = {};
  for (const [name, doc] of Object.entries(table.modules)) {
    manifests[name] = parseManifest(doc, `${file}#modules.${name}`);
  }
  let byFeature: string[] | undefined;
  if (table.byFeature !== undefined) {
    if (!names(table.byFeature)) {
      throw new Error(`${file}#byFeature: expected string[]`);
    }
    byFeature = table.byFeature as string[];
  }
  let features: Record<string, PluginTableFeature> | undefined;
  if (table.features !== undefined) {
    if (!isRecord(table.features)) {
      throw new Error(`${file}#features: expected object`);
    }
    features = {};
    for (const [fname, raw] of Object.entries(table.features)) {
      if (!isRecord(raw) || (raw.kind !== "additive" && raw.kind !== "config")) {
        throw new Error(`${file}#features.${fname}: expected { kind: "additive" | "config" }`);
      }
      features[fname] = {
        kind: raw.kind,
        ...(typeof raw.default === "boolean" ? { default: raw.default } : {}),
        ...(typeof raw.title === "string" ? { title: raw.title } : {}),
        ...(typeof raw.titleZh === "string" ? { titleZh: raw.titleZh } : {}),
        ...(names(raw.ifaces) ? { ifaces: raw.ifaces as string[] } : {}),
      };
    }
  }
  let deps: PluginTableDep[] | undefined;
  if (table.deps !== undefined) {
    if (!Array.isArray(table.deps)) {
      throw new Error(`${file}#deps: expected array`);
    }
    deps = table.deps.map((raw, i) => {
      if (!isRecord(raw) || typeof raw.package !== "string" || raw.package.trim() === "") {
        throw new Error(`${file}#deps[${i}]: expected { package: string }`);
      }
      if (raw.when !== undefined && typeof raw.when !== "string") {
        throw new Error(`${file}#deps[${i}].when: expected string`);
      }
      if (raw.features !== undefined && !names(raw.features)) {
        throw new Error(`${file}#deps[${i}].features: expected string[]`);
      }
      return {
        package: raw.package,
        ...(typeof raw.when === "string" ? { when: raw.when } : {}),
        ...(Array.isArray(raw.features) ? { features: raw.features as string[] } : {}),
      };
    });
  }
  return {
    file,
    ifaces: { ifaces: table.ifaces, types: table.types } as IfaceTable,
    manifests,
    plugin: {
      modules: (plugin.modules ?? []) as string[],
      replaces: (plugin.replaces ?? []) as string[],
    },
    ...(features !== undefined ? { features } : {}),
    ...(byFeature !== undefined ? { byFeature } : {}),
    ...(deps !== undefined ? { deps } : {}),
  };
}

/**
 * The file an `import "<name>"` of the package at `dir` would load: `exports["."]` — a string, or
 * its `import` / `node` / `default` condition — else `main` (with `.js` supplied when it is written
 * without one), else `index.js`. Null when the package.json will not read. The file may not
 * exist: a package that carries only content has no entry at all.
 */
export function packageEntry(dir: string): string | null {
  let pkg: { exports?: unknown; main?: unknown };
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")) as typeof pkg;
  } catch {
    return null;
  }
  const condition = (value: unknown): string | null => {
    if (typeof value === "string") return value;
    if (value === null || typeof value !== "object") return null;
    const v = value as Record<string, unknown>;
    return condition(v.import) ?? condition(v.node) ?? condition(v.default) ?? null;
  };
  let rel: string | null = null;
  const exp = pkg.exports;
  if (typeof exp === "string") rel = exp;
  else if (exp !== null && typeof exp === "object") {
    const table = exp as Record<string, unknown>;
    rel = condition("." in table ? table["."] : table);
  }
  rel ??= typeof pkg.main === "string" ? pkg.main : "./index.js";
  const file = path.resolve(dir, rel);
  if (!fs.existsSync(file) && path.extname(file) === "" && fs.existsSync(`${file}.js`)) {
    return `${file}.js`;
  }
  return file;
}
