/**
 * Static pre-install feature resolution & backing-package installation pipeline (PRFC-0039 + PRFC-0005).
 *
 * Resolves a plugin's conditional `ifaces.json#deps` against the host's partition features
 * (e.g. `target:linux-x64-gnu`) and requested additive features BEFORE downloading any tarball.
 * Pins both pre-install `ifaces.json` and unpacked `package/ifaces.json` to `ifacesIntegrity`
 * so a mirror or MITM cannot tamper with dependency consent.
 */
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  createBuiltinPartitionEvaluator,
  currentHostEnvironment,
  evaluateFeatureExpr,
  formatFeatureExpr,
  libraryParts,
  parseFeatureExpr,
  parsePluginTable,
  type HostEnvironment,
  type PluginTable,
} from "@prismshadow/penguin-core";
import {
  indexChannelOf,
  type IndexChannel,
  type IndexDocumentEntry,
} from "@prismshadow/penguin-core/plugin-index";
import { installChannel, removeWithoutNpm, type WithoutNpm } from "./direct-install.js";
import { installedPackageDir, pluginsPrefix, type InstalledPackage } from "./install.js";
import { selectIndexChannel } from "./registry.js";

export class FeatureResolveError extends Error {
  constructor(
    readonly code:
      | "not_found"
      | "channel_unavailable"
      | "ifaces_fetch_failed"
      | "ifaces_integrity_mismatch"
      | "ifaces_invalid"
      | "unknown_feature"
      | "dep_missing"
      | "cycle",
    message: string,
  ) {
    super(message);
    this.name = "FeatureResolveError";
  }
}

export interface MarketFilterOptions {
  showInternal?: boolean;
  showAllTargets?: boolean;
  hostEnv?: HostEnvironment;
}

export function formatHostTarget(env?: HostEnvironment): string {
  const host = env ?? currentHostEnvironment();
  const base = `${host.platform}-${host.arch}`;
  return host.platform === "linux" && host.libc ? `${base}-${host.libc}` : base;
}

/**
 * Discovery-only filtering using flat atomic `tags` from `index.json`.
 * Never blocks explicit install or static `ifaces.json#deps` resolution.
 */
export function filterMarketEntries(
  entries: readonly IndexDocumentEntry[],
  options: MarketFilterOptions = {},
): IndexDocumentEntry[] {
  const showInternal = options.showInternal ?? false;
  const showAllTargets = options.showAllTargets ?? false;
  const host = options.hostEnv ?? currentHostEnvironment();
  const fullTarget = formatHostTarget(host);
  const coarseTarget = `${host.platform}-${host.arch}`;

  return entries.filter((entry) => {
    const tags = entry.tags ?? [];
    if (!showInternal && tags.includes("internal")) return false;
    if (!showAllTargets) {
      const targetTags = tags.filter((t) => t.startsWith("target:"));
      if (targetTags.length > 0) {
        const matches = targetTags.some(
          (t) => t === `target:${fullTarget}` || t === `target:${coarseTarget}`,
        );
        if (!matches) return false;
      }
    }
    return true;
  });
}

export interface InstallPlanItem {
  name: string;
  version: string;
  integrity?: string;
  ifacesUrl?: string;
  ifacesIntegrity?: string;
  channel: IndexChannel;
  /** True when the package ships no bootable server modules (e.g. pure native backing package). */
  backingOnly: boolean;
  requiredBy: Array<{ from: string; when?: string }>;
  activatedFeatures: string[];
  table?: PluginTable;
}

export interface InstallPlan {
  root: {
    name: string;
    version: string;
    requestedFeatures: string[];
  };
  hostTarget: string;
  /** Partition atoms that evaluated true during resolution, e.g. `["target:linux-x64-gnu"]`. */
  matchedPartitions: string[];
  /** Topologically ordered: backing/dependency packages first, root facade last. */
  items: InstallPlanItem[];
}

export interface ResolveInstallPlanOptions {
  specifier: string;
  requestedFeatures?: readonly string[];
  entries: readonly IndexDocumentEntry[];
  hostEnv?: HostEnvironment;
  fetchImpl?: typeof fetch;
}

function sha512Integrity(bytes: Uint8Array): string {
  return `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
}

function splitSpecifier(specifier: string): { name: string; version?: string } {
  const trimmed = specifier.trim();
  const at = trimmed.startsWith("@") ? trimmed.indexOf("@", 1) : trimmed.indexOf("@");
  if (at === -1) return { name: trimmed };
  return { name: trimmed.slice(0, at), version: trimmed.slice(at + 1) || undefined };
}

function selectEntry(
  entries: readonly IndexDocumentEntry[],
  name: string,
  version?: string,
): { entry: IndexDocumentEntry; channel: IndexChannel } {
  const pool = entries.filter((e) => e.name === name);
  if (pool.length === 0) {
    throw new FeatureResolveError("not_found", `Package "${name}" was not found in the plugin index.`);
  }
  const picked = selectIndexChannel(pool, version);
  if (picked.channel === null) {
    throw new FeatureResolveError(
      "channel_unavailable",
      picked.fault ?? `No installable channel found for "${name}"${version ? `@${version}` : ""}.`,
    );
  }
  const entry = pool.find(
    (e) => e.version === picked.channel!.version && e.integrity === picked.channel!.integrity,
  );
  if (!entry) {
    throw new FeatureResolveError(
      "not_found",
      `Resolved entry for "${name}@${picked.channel.version}" disappeared.`,
    );
  }
  const check = indexChannelOf(entry);
  if (check.fault !== null || check.channel === null) {
    throw new FeatureResolveError("channel_unavailable", check.fault ?? `Invalid channel for "${name}".`);
  }
  return { entry, channel: check.channel };
}

function expandAdditiveFeatures(
  table: PluginTable | undefined,
  requested: readonly string[],
): string[] {
  const declared = table?.features ?? {};
  const declaredNames = Object.keys(declared);
  for (const req of requested) {
    if (declaredNames.length > 0 && !(req in declared)) {
      throw new FeatureResolveError(
        "unknown_feature",
        `Unknown feature "${req}". Declared features: ${declaredNames.join(", ")}.`,
      );
    }
  }
  const active = new Set<string>();
  for (const [name, spec] of Object.entries(declared)) {
    if (spec.default === true) active.add(name);
  }
  for (const req of requested) active.add(req);
  return [...active].sort();
}

function isBackingOnlyTable(table: PluginTable | undefined): boolean {
  if (!table) return true;
  return (table.plugin?.modules?.length ?? 0) === 0;
}

function hasAnyLibraryPart(pkgDir: string): boolean {
  const parts = libraryParts(pkgDir);
  return parts.skills || parts.hooks || parts.mcp || parts.workbenches;
}

/**
 * Statically resolves a plugin and its conditional `ifaces.json#deps` closure against the
 * index server's extracted `ifaces.json` assets — downloading ZERO `.tgz` tarballs.
 */
export async function resolvePluginInstallPlan(
  options: ResolveInstallPlanOptions,
): Promise<InstallPlan> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const hostTarget = formatHostTarget(options.hostEnv);
  const partitionEval = createBuiltinPartitionEvaluator(options.hostEnv);

  const visited = new Map<string, InstallPlanItem>();
  const order: InstallPlanItem[] = [];
  const visiting = new Set<string>();

  async function visit(
    name: string,
    version: string | undefined,
    requestedFeatures: readonly string[],
    requiredBy: { from: string; when?: string } | null,
  ): Promise<InstallPlanItem> {
    const existing = visited.get(name);
    if (existing) {
      if (requiredBy) existing.requiredBy.push(requiredBy);
      // Additive feature union across multiple dependents!
      existing.activatedFeatures = expandAdditiveFeatures(existing.table, [
        ...existing.activatedFeatures,
        ...requestedFeatures,
      ]);
      return existing;
    }
    if (visiting.has(name)) {
      throw new FeatureResolveError("cycle", `Circular plugin dependency detected involving "${name}".`);
    }
    visiting.add(name);

    let selected: { entry: IndexDocumentEntry; channel: IndexChannel };
    try {
      selected = selectEntry(options.entries, name, version);
    } catch (err) {
      if (requiredBy && err instanceof FeatureResolveError && err.code === "not_found") {
        throw new FeatureResolveError(
          "dep_missing",
          `Activated dependency "${name}" (required by "${requiredBy.from}" when "${requiredBy.when ?? "always"}" on host "${hostTarget}") is not available in the plugin index.`,
        );
      }
      throw err;
    }

    const { entry, channel } = selected;
    let table: PluginTable | undefined;

    if (entry.ifaces) {
      const res = await fetchImpl(entry.ifaces);
      if (!res.ok) {
        throw new FeatureResolveError(
          "ifaces_fetch_failed",
          `Failed to fetch ifaces.json for "${entry.name}@${entry.version}" from ${entry.ifaces}: HTTP ${res.status}.`,
        );
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (entry.ifacesIntegrity) {
        const actual = sha512Integrity(bytes);
        if (actual !== entry.ifacesIntegrity) {
          throw new FeatureResolveError(
            "ifaces_integrity_mismatch",
            `ifaces.json integrity mismatch for "${entry.name}@${entry.version}": expected ${entry.ifacesIntegrity}, got ${actual}. Refusing tampered metadata before consent.`,
          );
        }
      }
      try {
        table = parsePluginTable(Buffer.from(bytes).toString("utf8"), entry.ifaces);
      } catch (err) {
        throw new FeatureResolveError(
          "ifaces_invalid",
          `Invalid ifaces.json for "${entry.name}@${entry.version}": ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    const activatedFeatures = expandAdditiveFeatures(table, requestedFeatures);
    const activeSet = new Set(activatedFeatures);

    // Evaluate conditional deps statically!
    for (const dep of table?.deps ?? []) {
      let active = true;
      let canonicalWhen: string | undefined;
      if (dep.when !== undefined) {
        const ast = parseFeatureExpr(dep.when);
        canonicalWhen = formatFeatureExpr(ast);
        active = await evaluateFeatureExpr(ast, {
          enabledFeatures: activeSet,
          checkPartition: (ns, val) => partitionEval.checkPartition(ns, val),
        });
      }
      if (!active) continue;
      const depSpec = splitSpecifier(dep.package);
      await visit(depSpec.name, depSpec.version, dep.features ?? [], {
        from: `${entry.name}@${entry.version}`,
        ...(canonicalWhen !== undefined ? { when: canonicalWhen } : {}),
      });
    }

    const item: InstallPlanItem = {
      name: entry.name,
      version: entry.version,
      ...(entry.integrity !== undefined ? { integrity: entry.integrity } : {}),
      ...(entry.ifaces !== undefined ? { ifacesUrl: entry.ifaces } : {}),
      ...(entry.ifacesIntegrity !== undefined ? { ifacesIntegrity: entry.ifacesIntegrity } : {}),
      channel,
      backingOnly: isBackingOnlyTable(table),
      requiredBy: requiredBy ? [requiredBy] : [],
      activatedFeatures,
      ...(table !== undefined ? { table } : {}),
    };

    visiting.delete(name);
    visited.set(name, item);
    order.push(item);
    return item;
  }

  const parsed = splitSpecifier(options.specifier);
  const rootItem = await visit(
    parsed.name,
    parsed.version,
    options.requestedFeatures ?? [],
    null,
  );

  return {
    root: {
      name: rootItem.name,
      version: rootItem.version,
      requestedFeatures: [...(options.requestedFeatures ?? [])],
    },
    hostTarget,
    matchedPartitions: partitionEval.matchedPartitions(),
    items: order,
  };
}

export interface ServerLockPackageEntry {
  version: string;
  integrity?: string;
  ifacesIntegrity?: string;
  source: string;
  backingOnly: boolean;
  features: string[];
  requiredBy: Array<{ from: string; when?: string }>;
}

export interface ServerPluginsLock {
  schemaVersion: 1;
  generatedAt: string;
  hostTarget: string;
  matchedPartitions: string[];
  packages: Record<string, ServerLockPackageEntry>;
}

export interface ExecutePlanResult {
  installed: InstalledPackage[];
  bootablePlugins: string[];
  backingPackages: string[];
  lockPath: string;
  lock: ServerPluginsLock;
}

/**
 * Executes a resolved InstallPlan without npm (`direct-install.ts#installChannel`):
 * 1. Downloads and verifies each tarball's `sha512` in topological order;
 * 2. Verifies the unpacked `package/ifaces.json` matches the pre-install `ifacesIntegrity`;
 * 3. Admits backing packages (`backingOnly: true` & `requiredBy.length > 0`) without listing them as bootable modules;
 * 4. Writes `<root>/plugins/plugins.lock.json` (PRFC-0005 Layer 4 Server Lock).
 */
export async function executeInstallPlanWithoutNpm(
  root: string,
  plan: InstallPlan,
  io: WithoutNpm,
): Promise<ExecutePlanResult> {
  const installed: InstalledPackage[] = [];
  const bootablePlugins: string[] = [];
  const backingPackages: string[] = [];
  const lockPackages: Record<string, ServerLockPackageEntry> = {};

  for (const item of plan.items) {
    const pkg = await installChannel(root, item.channel, io);
    const pkgDir = installedPackageDir(pluginsPrefix(root), item.name);

    // Post-unpack verification: unpacked ifaces.json MUST match pre-install ifacesIntegrity!
    if (item.ifacesIntegrity) {
      const unpackedIfacesPath = path.join(pkgDir, "ifaces.json");
      let bytes: Uint8Array;
      try {
        bytes = await fs.readFile(unpackedIfacesPath);
      } catch {
        await removeWithoutNpm(root, item.name);
        throw new FeatureResolveError(
          "ifaces_integrity_mismatch",
          `Unpacked package "${item.name}@${item.version}" is missing ifaces.json despite pre-install pin ${item.ifacesIntegrity}. Removed.`,
        );
      }
      const actual = sha512Integrity(bytes);
      if (actual !== item.ifacesIntegrity) {
        await removeWithoutNpm(root, item.name);
        throw new FeatureResolveError(
          "ifaces_integrity_mismatch",
          `Unpacked ifaces.json for "${item.name}@${item.version}" does not match pre-install pin: expected ${item.ifacesIntegrity}, got ${actual}. Removed.`,
        );
      }
    }

    const isLibrary = hasAnyLibraryPart(pkgDir);
    const backingOnly = item.backingOnly && !isLibrary;

    // Backing-package admission rule (Gap 5):
    // A root package (requiredBy empty) with backingOnly=true is NOT a valid standalone plugin.
    if (backingOnly && item.requiredBy.length === 0) {
      await removeWithoutNpm(root, item.name);
      throw new FeatureResolveError(
        "ifaces_invalid",
        `"${item.name}@${item.version}" declares no server modules or library parts and was not requested as a backing package. Removed.`,
      );
    }

    installed.push(pkg);
    if (backingOnly) {
      backingPackages.push(item.name);
    } else if (!item.backingOnly) {
      bootablePlugins.push(item.name);
    }

    lockPackages[item.name] = {
      version: item.version,
      ...(item.integrity !== undefined ? { integrity: item.integrity } : {}),
      ...(item.ifacesIntegrity !== undefined ? { ifacesIntegrity: item.ifacesIntegrity } : {}),
      source: item.channel.url,
      backingOnly,
      features: item.activatedFeatures,
      requiredBy: item.requiredBy,
    };
  }

  const lock: ServerPluginsLock = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    hostTarget: plan.hostTarget,
    matchedPartitions: plan.matchedPartitions,
    packages: lockPackages,
  };
  const lockPath = path.join(pluginsPrefix(root), "plugins.lock.json");
  await fs.writeFile(lockPath, JSON.stringify(lock, null, 2) + "\n", "utf8");

  return {
    installed,
    bootablePlugins,
    backingPackages,
    lockPath,
    lock,
  };
}
