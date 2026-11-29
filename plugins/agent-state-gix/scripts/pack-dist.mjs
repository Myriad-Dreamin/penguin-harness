#!/usr/bin/env node
/**
 * Builds and packs `@penguinharness/agent-state-gix` as a PRFC-0039 Facade + TargetFeature
 * backing packages:
 *   1. Facade tarball (`@penguinharness/agent-state-gix@<ver>`): pure JS + `ifaces.json` (no `.node`).
 *   2. Real host backing tarball (`@penguinharness/agent-state-gix-<target>@<ver>`): `index.node` only.
 *   3. Optional cross-platform stub backing tarball (`darwin-arm64`) for TargetFeature selection tests.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(pluginRoot, "..", "..");
const outDir = path.resolve(process.argv[2] ?? path.join(repoRoot, "..", "artifacts"));

function sha512Of(bytes) {
  return `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
}

function hostTarget() {
  const base = `${process.platform}-${process.arch}`;
  if (process.platform !== "linux") return { triple: base, os: process.platform, cpu: process.arch, libc: undefined };
  const report = process.report?.getReport?.();
  const glibc = Boolean(report?.header?.glibcVersionRuntime);
  return {
    triple: `${base}-${glibc ? "gnu" : "musl"}`,
    os: "linux",
    cpu: process.arch,
    libc: glibc ? "glibc" : "musl",
  };
}

function packTarball(dir, destDir) {
  const out = execFileSync("pnpm", ["pack", "--pack-destination", destDir], {
    cwd: dir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  const tgz = out.split(/\r?\n/).find((l) => l.endsWith(".tgz")) ?? out;
  return path.isAbsolute(tgz) ? tgz : path.join(destDir, path.basename(tgz));
}

async function packBacking({ name, version, osName, cpuName, libcName, addonFile, stubBytes, destDir }) {
  const staging = await fsp.mkdtemp(path.join(os.tmpdir(), "penguin-gix-backing-"));
  try {
    const manifest = {
      name,
      version,
      description: `Native gitoxide addon for @penguinharness/agent-state-gix (${osName}-${cpuName}${libcName ? `-${libcName}` : ""}).`,
      license: "Apache-2.0",
      author: { name: "Prism-Shadow", url: "https://github.com/Prism-Shadow" },
      repository: {
        type: "git",
        url: "git+https://github.com/Prism-Shadow/penguin-harness.git",
        directory: "plugins/agent-state-gix",
      },
      engines: { node: ">=24" },
      os: [osName],
      cpu: [cpuName],
      ...(libcName ? { libc: [libcName] } : {}),
      main: "./index.node",
      exports: { ".": "./index.node", "./index.node": "./index.node" },
      files: ["index.node", "README.md", "LICENSE", "ifaces.json"],
    };
    const emptyBody = { ifaces: {}, types: {}, modules: {}, plugin: { modules: [], replaces: [] } };
    const hash = createHash("sha256").update(JSON.stringify(emptyBody)).digest("hex");
    await fsp.writeFile(path.join(staging, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
    await fsp.writeFile(
      path.join(staging, "ifaces.json"),
      JSON.stringify({ hash, ...emptyBody }, null, 1) + "\n",
    );
    await fsp.writeFile(
      path.join(staging, "README.md"),
      `# ${name}\n\nPlatform native backing package for \`@penguinharness/agent-state-gix\`.\n`,
    );
    await fsp.copyFile(path.join(repoRoot, "LICENSE"), path.join(staging, "LICENSE"));
    if (addonFile) {
      await fsp.copyFile(addonFile, path.join(staging, "index.node"));
    } else {
      await fsp.writeFile(path.join(staging, "index.node"), stubBytes);
    }
    const tgz = packTarball(staging, destDir);
    const bytes = await fsp.readFile(tgz);
    return {
      name,
      version,
      file: path.basename(tgz),
      path: tgz,
      bytes: bytes.byteLength,
      integrity: sha512Of(bytes),
    };
  } finally {
    await fsp.rm(staging, { recursive: true, force: true });
  }
}

await fsp.mkdir(outDir, { recursive: true });
const pkg = JSON.parse(await fsp.readFile(path.join(pluginRoot, "package.json"), "utf8"));
const addon = path.join(pluginRoot, "native", "index.node");
if (!fs.existsSync(addon)) {
  throw new Error(`Missing ${addon}; run \`pnpm run build:native\` first`);
}
// Ensure LICENSE exists at plugin root for pnpm pack
if (!fs.existsSync(path.join(pluginRoot, "LICENSE"))) {
  await fsp.copyFile(path.join(repoRoot, "LICENSE"), path.join(pluginRoot, "LICENSE"));
}

// 1. Build facade (`gen-ifaces` + `tsup`)
execFileSync("pnpm", ["run", "build"], { cwd: pluginRoot, stdio: "inherit" });

// 2. Pack facade tarball (no native/index.node)
const facadeTgz = packTarball(pluginRoot, outDir);
const facadeBytes = await fsp.readFile(facadeTgz);
const facade = {
  name: pkg.name,
  version: pkg.version,
  file: path.basename(facadeTgz),
  path: facadeTgz,
  bytes: facadeBytes.byteLength,
  integrity: sha512Of(facadeBytes),
};

// 3. Pack real host backing tarball
const target = hostTarget();
const hostBacking = await packBacking({
  name: `${pkg.name}-${target.triple}`,
  version: pkg.version,
  osName: target.os,
  cpuName: target.cpu,
  libcName: target.libc,
  addonFile: addon,
  destDir: outDir,
});

// 4. Pack non-matching darwin-arm64 stub backing tarball for cross-platform TargetFeature test
const darwinStub = await packBacking({
  name: `${pkg.name}-darwin-arm64`,
  version: pkg.version,
  osName: "darwin",
  cpuName: "arm64",
  stubBytes: Buffer.from("STUB-DARWIN-ARM64-ADDON-FOR-TARGET-FEATURE-DEMO\n"),
  destDir: outDir,
});

const summary = { hostTarget: target.triple, packages: [facade, hostBacking, darwinStub] };
await fsp.writeFile(path.join(outDir, "manifest.json"), JSON.stringify(summary, null, 2) + "\n");
console.log("\n=== Packed PRFC-0039 artifacts ===");
for (const p of summary.packages) {
  console.log(`  ${p.name}@${p.version} -> ${p.file} (${(p.bytes / 1024).toFixed(1)} KB) ${p.integrity}`);
}
