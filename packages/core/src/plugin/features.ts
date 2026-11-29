/**
 * Set-theoretic plugin feature primitives (PRFC-0039):
 * - AdditiveFeature (`kind: "additive" | "config"`): union-closed, never enters depMatrix.
 * - PartitionFeature: namespaced environment classifier (`TargetFeature`, `OsFeature`, etc.).
 * - Deps: static conditional dependency table projected into `ifaces.json`.
 */
import type { IfaceClass, ModuleClass } from "../kernel/decorators.js";
import type { Plugin } from "./index.js";

export type AdditiveFeatureEntry =
  | {
      readonly kind: "additive";
      readonly default?: boolean;
      readonly title?: string;
      readonly titleZh?: string;
      readonly ifaces?: readonly IfaceClass[];
      readonly modules?: readonly ModuleClass[];
    }
  | {
      readonly kind: "config";
      readonly default?: boolean;
      readonly title?: string;
      readonly titleZh?: string;
      readonly ifaces?: never;
      readonly modules?: readonly ModuleClass[];
    };

export interface AdditiveFeature {}

export interface PartitionFeatureMeta {
  readonly namespace: string;
  readonly values?: readonly string[];
  readonly pattern?: string;
}

export interface PartitionProbeCtx {
  /** Machine-scoped read-only memoization slot to avoid repeated probes. */
  cached<T>(key: string, compute: () => T): T;
}

export interface PartitionFeature {
  readonly namespace: string;
  check(ctx: PartitionProbeCtx, value: string): boolean | Promise<boolean>;
}

export interface DepEntry {
  /** Exact package version (`name@version`), never a semver range. */
  readonly package: string;
  /** Optional condition (`FeatureExpr` string or array joined with `&&`); absent = unconditional. */
  readonly when?: string | readonly string[];
  /** Optional upstream additive features (explicit for content-only plugins; inferred for code plugins). */
  readonly features?: readonly string[];
}

export interface DepsMeta {
  readonly depMatrix?: readonly (abstract new (...args: any[]) => PartitionFeature)[];
  readonly features?: readonly ModuleClass[];
  readonly deps: readonly DepEntry[];
}

export interface Deps {}

/** Identity helper preserving static literal inference for `export default definePlugin(...)`. */
export function definePlugin<T extends Plugin>(plugin: T): T {
  return plugin;
}

/** Detects the host Linux libc (`"gnu"` vs `"musl"`) without spawning subprocesses. */
function detectLinuxLibc(): "gnu" | "musl" | null {
  if (process.platform !== "linux") return null;
  try {
    const report = process.report?.getReport?.() as
      | { header?: { glibcVersionRuntime?: string } }
      | undefined;
    if (report?.header?.glibcVersionRuntime) return "gnu";
  } catch {
    // Fall through to musl when report is unavailable on musl builds.
  }
  return "musl";
}

export interface HostEnvironment {
  readonly platform: string;
  readonly arch: string;
  readonly libc?: "gnu" | "musl" | null;
}

export function currentHostEnvironment(): HostEnvironment {
  return {
    platform: process.platform,
    arch: process.arch,
    libc: detectLinuxLibc(),
  };
}

/**
 * Built-in `target` PartitionFeature (`target:linux-x64`, `target:linux-x64-gnu`,
 * `target:darwin-arm64`, `target:win32-x64`, ...).
 */
export class TargetFeature implements PartitionFeature {
  static readonly namespace = "target";
  static readonly pattern = "^[a-z0-9]+-[a-z0-9]+(?:-(?:gnu|musl))?$";
  readonly namespace = "target";

  constructor(private readonly env?: HostEnvironment) {}

  check(ctx: PartitionProbeCtx, value: string): boolean {
    const host = ctx.cached("builtin:host-env", () => this.env ?? currentHostEnvironment());
    const base = `${host.platform}-${host.arch}`;
    if (value === base) return true;
    if (host.platform === "linux" && host.libc) {
      return value === `${base}-${host.libc}`;
    }
    return false;
  }
}

/** Built-in `os` PartitionFeature (`os:linux`, `os:darwin`, `os:win32`, `os:posix`). */
export class OsFeature implements PartitionFeature {
  static readonly namespace = "os";
  static readonly values = ["linux", "darwin", "win32", "posix"] as const;
  readonly namespace = "os";

  constructor(private readonly env?: HostEnvironment) {}

  check(ctx: PartitionProbeCtx, value: string): boolean {
    const host = ctx.cached("builtin:host-env", () => this.env ?? currentHostEnvironment());
    if (value === "posix") return host.platform === "linux" || host.platform === "darwin";
    return host.platform === value;
  }
}

/** Built-in `arch` PartitionFeature (`arch:x64`, `arch:arm64`). */
export class ArchFeature implements PartitionFeature {
  static readonly namespace = "arch";
  static readonly values = ["x64", "arm64"] as const;
  readonly namespace = "arch";

  constructor(private readonly env?: HostEnvironment) {}

  check(ctx: PartitionProbeCtx, value: string): boolean {
    const host = ctx.cached("builtin:host-env", () => this.env ?? currentHostEnvironment());
    return host.arch === value;
  }
}

/** Built-in `libc` PartitionFeature (`libc:gnu`, `libc:musl`). */
export class LibcFeature implements PartitionFeature {
  static readonly namespace = "libc";
  static readonly values = ["gnu", "musl"] as const;
  readonly namespace = "libc";

  constructor(private readonly env?: HostEnvironment) {}

  check(ctx: PartitionProbeCtx, value: string): boolean {
    const host = ctx.cached("builtin:host-env", () => this.env ?? currentHostEnvironment());
    return host.libc === value;
  }
}

export function createBuiltinPartitionEvaluator(env?: HostEnvironment): {
  checkPartition(ns: string, value: string): boolean | Promise<boolean>;
  matchedPartitions(): string[];
} {
  const probeCache = new Map<string, unknown>();
  const ctx: PartitionProbeCtx = {
    cached<T>(key: string, compute: () => T): T {
      if (probeCache.has(key)) return probeCache.get(key) as T;
      const val = compute();
      probeCache.set(key, val);
      return val;
    },
  };
  const classifiers = new Map<string, PartitionFeature>([
    ["target", new TargetFeature(env)],
    ["os", new OsFeature(env)],
    ["arch", new ArchFeature(env)],
    ["libc", new LibcFeature(env)],
  ]);
  const resultCache = new Map<string, boolean>();
  const matched = new Set<string>();

  return {
    async checkPartition(ns: string, value: string): Promise<boolean> {
      const key = `${ns}:${value}`;
      if (resultCache.has(key)) return resultCache.get(key)!;
      const classifier = classifiers.get(ns);
      // Unknown namespace safely degrades to false (PRFC-0039 §2.5).
      const hit = classifier === undefined ? false : Boolean(await classifier.check(ctx, value));
      resultCache.set(key, hit);
      if (hit) matched.add(key);
      return hit;
    },
    matchedPartitions(): string[] {
      return [...matched].sort();
    },
  };
}
