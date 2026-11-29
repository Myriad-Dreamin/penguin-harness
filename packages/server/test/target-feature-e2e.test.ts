import { execFileSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { httpPluginRegistry } from "../src/plugin/registry.js";
import {
  executeInstallPlanWithoutNpm,
  FeatureResolveError,
  filterMarketEntries,
  resolvePluginInstallPlan,
} from "../src/plugin/feature-resolve.js";
import { loadPlugins } from "../src/plugin/loader.js";
import { installedPackageDir, pluginsPrefix } from "../src/plugin/install.js";

const INDEX_BASE = process.env.DEMO_INDEX_URL ?? "http://127.0.0.1:18939";
const INDEX_URL = `${INDEX_BASE}/index.json`;

interface ServerReq {
  method: string;
  path: string;
  status: number;
  bytes: number;
  ts: number;
}

async function resetServerRequests(): Promise<void> {
  const res = await fetch(`${INDEX_BASE}/__reset-requests`, { method: "POST" });
  expect(res.ok).toBe(true);
}

async function getServerRequests(): Promise<ServerReq[]> {
  const res = await fetch(`${INDEX_BASE}/__requests`);
  expect(res.ok).toBe(true);
  return (await res.json()) as ServerReq[];
}

async function setTamperIfaces(on: boolean): Promise<void> {
  const res = await fetch(`${INDEX_BASE}/__tamper-ifaces?on=${on ? "1" : "0"}`, {
    method: "POST",
  });
  expect(res.ok).toBe(true);
}

describe("TargetFeature & Facade/Backing Distribution Live E2E", () => {
  let dataRoot: string;

  beforeAll(async () => {
    dataRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "penguin-target-feature-e2e-"));
    await setTamperIfaces(false);
  });

  afterAll(async () => {
    await setTamperIfaces(false).catch(() => {});
    if (dataRoot) {
      await fsp.rm(dataRoot, { recursive: true, force: true });
    }
  });

  it("A. Market discovery filters backing packages via atomic tags without blocking install", async () => {
    const entries = await httpPluginRegistry([INDEX_URL]).index();
    expect(entries.length).toBe(3);

    // Default market view: only user-facing facade visible, internal backing packages hidden
    const defaultMarket = filterMarketEntries(entries);
    expect(defaultMarket.map((e) => e.name)).toEqual(["@penguinharness/agent-state-gix"]);

    // Advanced toggle (showInternal=true): shows host-matching linux-x64-gnu, still hides darwin-arm64
    const withInternal = filterMarketEntries(entries, { showInternal: true });
    expect(withInternal.map((e) => e.name).sort()).toEqual([
      "@penguinharness/agent-state-gix",
      "@penguinharness/agent-state-gix-linux-x64-gnu",
    ]);

    // Show everything (showInternal + showAllTargets)
    const all = filterMarketEntries(entries, { showInternal: true, showAllTargets: true });
    expect(all.length).toBe(3);
  });

  it("B & C & D. Static pre-install expansion (0 tarballs) -> No-npm Direct Install -> Real loadPlugins + Rust gitoxide commit/walk", async () => {
    const entries = await httpPluginRegistry([INDEX_URL]).index();

    // --- CHECK B: Static Pre-Install Resolution (ZERO tarballs downloaded!) ---
    await resetServerRequests();
    const plan = await resolvePluginInstallPlan({
      specifier: "@penguinharness/agent-state-gix",
      entries,
    });

    expect(plan.hostTarget).toBe("linux-x64-gnu");
    expect(plan.matchedPartitions).toContain("target:linux-x64-gnu");
    expect(plan.items.map((i) => i.name)).toEqual([
      "@penguinharness/agent-state-gix-linux-x64-gnu",
      "@penguinharness/agent-state-gix",
    ]);
    // Backing package is flagged backingOnly with exact provenance
    expect(plan.items[0]!.backingOnly).toBe(true);
    expect(plan.items[0]!.requiredBy).toEqual([
      { from: "@penguinharness/agent-state-gix@0.1.0", when: "target:linux-x64-gnu" },
    ]);
    // Facade is bootable (backingOnly=false)
    expect(plan.items[1]!.backingOnly).toBe(false);
    // darwin-arm64 was NOT planned
    expect(plan.items.some((i) => i.name.includes("darwin"))).toBe(false);

    const preConsentReqs = await getServerRequests();
    const preConsentTarballs = preConsentReqs.filter((r) => r.path.startsWith("/tarballs/"));
    const preConsentIfaces = preConsentReqs.filter((r) => r.path.endsWith("/ifaces.json"));
    expect(preConsentTarballs).toEqual([]);
    expect(preConsentIfaces.length).toBe(2);

    // --- CHECK C: Real No-npm Direct Install + sha512 + ifacesIntegrity + Server Lock ---
    await resetServerRequests();
    const execResult = await executeInstallPlanWithoutNpm(dataRoot, plan, {
      fetch,
      npmNotes: ["e2e demo: no npm available (desktop mode)"],
    });

    expect(execResult.bootablePlugins).toEqual(["@penguinharness/agent-state-gix"]);
    expect(execResult.backingPackages).toEqual(["@penguinharness/agent-state-gix-linux-x64-gnu"]);
    expect(execResult.installed.every((p) => p.withoutNpm === true)).toBe(true);

    // Verify ONLY the 2 needed tarballs were downloaded — NEVER darwin-arm64!
    const installReqs = await getServerRequests();
    const downloadedTarballs = installReqs
      .filter((r) => r.path.startsWith("/tarballs/"))
      .map((r) => path.basename(r.path));
    expect(downloadedTarballs).toEqual([
      "penguinharness-agent-state-gix-linux-x64-gnu-0.1.0.tgz",
      "penguinharness-agent-state-gix-0.1.0.tgz",
    ]);

    // Verify facade directory has ZERO local native/ binary, while backing directory has index.node!
    const prefix = pluginsPrefix(dataRoot);
    const facadeDir = installedPackageDir(prefix, "@penguinharness/agent-state-gix");
    const backingDir = installedPackageDir(prefix, "@penguinharness/agent-state-gix-linux-x64-gnu");
    expect(fs.existsSync(path.join(facadeDir, "native", "index.node"))).toBe(false);
    expect(fs.existsSync(path.join(backingDir, "index.node"))).toBe(true);

    // Verify Server Lock (PRFC-0005 Layer 4)
    expect(fs.existsSync(execResult.lockPath)).toBe(true);
    const lockJson = JSON.parse(await fsp.readFile(execResult.lockPath, "utf8"));
    expect(lockJson.hostTarget).toBe("linux-x64-gnu");
    expect(lockJson.matchedPartitions).toContain("target:linux-x64-gnu");
    expect(Object.keys(lockJson.packages).sort()).toEqual([
      "@penguinharness/agent-state-gix",
      "@penguinharness/agent-state-gix-linux-x64-gnu",
    ]);
    expect(lockJson.packages["@penguinharness/agent-state-gix-linux-x64-gnu"].backingOnly).toBe(true);
    expect(lockJson.packages["@penguinharness/agent-state-gix"].backingOnly).toBe(false);

    // --- CHECK D: Real PenguinHarness loadPlugins() + Real Rust gitoxide Execution! ---
    // Project config lists ONLY the facade — NEVER the backing package!
    const projectDir = path.join(dataRoot, "projects", "demo-proj");
    await fsp.mkdir(projectDir, { recursive: true });
    await fsp.writeFile(
      path.join(projectDir, ".project_config.toml"),
      `[plugins]\n"@penguinharness/agent-state-gix" = "*"\n`,
      "utf8",
    );

    const loaded = await loadPlugins(dataRoot, null);
    expect([...loaded.failed.entries()]).toEqual([]);
    expect(loaded.loaded.length).toBe(1);
    expect(loaded.loaded[0]!.specifier).toBe("@penguinharness/agent-state-gix");
    // Confirm it loaded from our freshly installed dataRoot prefix (not workspace dev copy!)
    expect(loaded.loaded[0]!.file).toContain(facadeDir);

    // Import the installed facade directly and execute real Rust gitoxide native operations!
    const facadeMod = (await import(
      pathToFileURL(path.join(facadeDir, "dist", "index.js")).href
    )) as {
      nativePackageName: () => string;
      loadNative: () => {
        engineVersion: () => string;
        openRepo: (gitdir: string) => Promise<{
          prepareCommit: (input: unknown) => Promise<{ commit: string; tree: string }>;
          casRef: (refName: string, newCommit: string, expectedParent?: string) => Promise<void>;
          listTree: (
            commitOid: string,
            prefix: string,
            withSize: boolean,
          ) => Promise<Array<{ rel: string; oid: string; mode: string; size?: number }> | null>;
          walkHistory: (
            fromCommit: string,
            prefix: string,
            limit: number,
            maxWalk: number,
          ) => Promise<Array<{ commit: string; tree: string; committerTime: number }>>;
          close: () => void;
        }>;
      };
    };

    expect(facadeMod.nativePackageName()).toBe("@penguinharness/agent-state-gix-linux-x64-gnu");
    const native = facadeMod.loadNative();
    const engineVersion = native.engineVersion();
    expect(engineVersion).toMatch(/gitoxide/i);

    // Initialize a real bare git repository and run commit + listTree + walkHistory via Rust gitoxide!
    const bareGitDir = path.join(dataRoot, "test-state.git");
    execFileSync("git", ["init", "--bare", bareGitDir], { stdio: "ignore" });
    const repo = await native.openRepo(bareGitDir);
    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const id = { name: "Demo Bot", email: "demo@penguin.local", whenSeconds: nowSec, whenOffsetMinutes: 0 };
      const prepared = await repo.prepareCommit({
        prefix: "wb",
        changeKind: "replace",
        files: [{ rel: "hello.txt", body: Buffer.from("Hello from TargetFeature + gitoxide!\n") }],
        message: "demo: commit via TargetFeature backing package",
        author: id,
        committer: id,
      });
      await repo.casRef("refs/heads/main", prepared.commit);
      const tree = await repo.listTree(prepared.commit, "wb", true);
      expect(tree?.map((e) => e.rel)).toEqual(["hello.txt"]);
      const history = await repo.walkHistory(prepared.commit, "wb", 10, 10);
      expect(history.length).toBe(1);
      expect(history[0]!.commit).toBe(prepared.commit);
    } finally {
      repo.close();
    }
  });

  it("E1. Cross-platform simulation selects darwin-arm64 on macOS arm64", async () => {
    const entries = await httpPluginRegistry([INDEX_URL]).index();
    const plan = await resolvePluginInstallPlan({
      specifier: "@penguinharness/agent-state-gix",
      entries,
      hostEnv: { platform: "darwin", arch: "arm64", libc: null },
    });
    expect(plan.hostTarget).toBe("darwin-arm64");
    expect(plan.items.map((i) => i.name)).toEqual([
      "@penguinharness/agent-state-gix-darwin-arm64",
      "@penguinharness/agent-state-gix",
    ]);
  });

  it("E2. Missing target backing package fails statically BEFORE downloading any tarball", async () => {
    const entries = await httpPluginRegistry([INDEX_URL]).index();
    await resetServerRequests();
    await expect(
      resolvePluginInstallPlan({
        specifier: "@penguinharness/agent-state-gix",
        entries,
        hostEnv: { platform: "linux", arch: "x64", libc: "musl" },
      }),
    ).rejects.toMatchObject({
      name: "FeatureResolveError",
      code: "dep_missing",
    });

    const reqs = await getServerRequests();
    expect(reqs.filter((r) => r.path.startsWith("/tarballs/"))).toEqual([]);
  });

  it("E3. Tampered ifaces.json is caught by ifacesIntegrity BEFORE user consent", async () => {
    const entries = await httpPluginRegistry([INDEX_URL]).index();
    await setTamperIfaces(true);
    try {
      await expect(
        resolvePluginInstallPlan({
          specifier: "@penguinharness/agent-state-gix",
          entries,
        }),
      ).rejects.toMatchObject({
        name: "FeatureResolveError",
        code: "ifaces_integrity_mismatch",
      });
    } finally {
      await setTamperIfaces(false);
    }
  });
});
