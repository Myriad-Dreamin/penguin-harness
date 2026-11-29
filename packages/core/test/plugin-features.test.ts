import { describe, expect, it } from "vitest";
import {
  createBuiltinPartitionEvaluator,
  evaluateFeatureExpr,
  FeatureExprError,
  formatFeatureExpr,
  isValidMarketTag,
  parseFeatureExpr,
  parsePluginTables,
  pluginTablesToToml,
} from "../src/index.js";
import { parsePluginIndex } from "../src/plugin/index-document.js";

describe("FeatureExpr LL(1) parser & evaluator (PRFC-0039)", () => {
  it("parses, canonicalizes, and evaluates valid boolean expressions", async () => {
    const ast = parseFeatureExpr("cuda && (os:linux || os:darwin) && !env:cygwin");
    expect(formatFeatureExpr(ast)).toBe("cuda && (os:linux || os:darwin) && !env:cygwin");

    const ev = createBuiltinPartitionEvaluator({ platform: "linux", arch: "x64", libc: "gnu" });
    // Unknown namespace `env:cygwin` safely degrades to false -> !false === true
    expect(
      await evaluateFeatureExpr(ast, {
        enabledFeatures: new Set(["cuda"]),
        checkPartition: ev.checkPartition,
      }),
    ).toBe(true);
    expect(
      await evaluateFeatureExpr(ast, {
        enabledFeatures: new Set([]),
        checkPartition: ev.checkPartition,
      }),
    ).toBe(false);
  });

  it("supports array shorthand implicitly joined with &&", () => {
    const ast = parseFeatureExpr(["ocr", "target:linux-x64-gnu"]);
    expect(formatFeatureExpr(ast)).toBe("ocr && target:linux-x64-gnu");
  });

  it("rejects pathological inputs strictly", () => {
    for (const bad of [
      "",
      "   ",
      "()",
      "a & b",
      "a | b",
      "a &! b",
      "!!cuda",
      "a and b",
      "not a",
      "true",
      "a:b:c",
      ":linux",
      "target:",
      "target: linux",
      "a &&",
      "&& a",
      "a || && b",
      "a!",
      "a b",
      "a >= 1",
      "target:*",
    ]) {
      expect(() => parseFeatureExpr(bad), `should reject ${JSON.stringify(bad)}`).toThrow(
        FeatureExprError,
      );
    }
  });

  it("matches TargetFeature for both 2-part and 3-part linux libc targets", async () => {
    const evGnu = createBuiltinPartitionEvaluator({ platform: "linux", arch: "x64", libc: "gnu" });
    expect(await evGnu.checkPartition("target", "linux-x64")).toBe(true);
    expect(await evGnu.checkPartition("target", "linux-x64-gnu")).toBe(true);
    expect(await evGnu.checkPartition("target", "linux-x64-musl")).toBe(false);
    expect(await evGnu.checkPartition("target", "darwin-arm64")).toBe(false);
    expect(evGnu.matchedPartitions()).toEqual(["target:linux-x64", "target:linux-x64-gnu"]);
  });
});

describe("Index tags, ifaces metadata, and ProjectConfig features", () => {
  it("validates flat atomic tags and rejects FeatureExpr operators in tags", () => {
    expect(isValidMarketTag("internal")).toBe(true);
    expect(isValidMarketTag("target:linux-x64")).toBe(true);
    expect(isValidMarketTag("target:linux-x64-gnu")).toBe(true);
    expect(isValidMarketTag("os:linux && arch:x64")).toBe(false);
    expect(isValidMarketTag("!target:win32-x64")).toBe(false);

    const rows = parsePluginIndex(
      [
        {
          name: "@penguinharness/agent-state-gix-linux-x64",
          version: "0.1.0",
          description: "native",
          authors: ["Prism Shadow"],
          license: "Apache-2.0",
          ifaces: "http://127.0.0.1:18899/assets/ifaces.json",
          ifacesIntegrity: "sha512-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
          tags: ["internal", "target:linux-x64"],
        },
      ],
      "test",
    );
    expect(rows[0]!.tags).toEqual(["internal", "target:linux-x64"]);
    expect(rows[0]!.ifaces).toBe("http://127.0.0.1:18899/assets/ifaces.json");
  });

  it("preserves features on a 16-char plugin name without misreading it as a machine table", () => {
    const tables = parsePluginTables({
      sixteencharpkg12: { features: ["cuda"] },
      Xk3v9Qa_bT2mLp0z: { "@example/reranker": { version: "1.2.0", features: ["cpu", "cuda"] } },
    });
    expect(tables?.all.sixteencharpkg12).toEqual({ features: ["cuda"] });
    expect(tables?.machines.Xk3v9Qa_bT2mLp0z?.["@example/reranker"]).toEqual({
      version: "1.2.0",
      features: ["cpu", "cuda"],
    });
    const toml = pluginTablesToToml(tables!);
    expect(toml.sixteencharpkg12).toEqual({ version: "*", features: ["cuda"] });
  });
});
