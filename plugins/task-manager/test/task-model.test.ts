import { describe, expect, it } from "vitest";
import type { TaskProcessInfo, TaskSessionInfo, TaskTreeResponse } from "../src/types";
import {
  DEFAULT_IDLE_LIMIT,
  compareSessionsBySort,
  deriveTaskSummary,
  formatProcessDisplay,
  hasActiveSessions,
  shortSessionId,
  sumSessionResources,
  sumSessionTokens,
  toggleSort,
  type ProcessDisplayLabels,
} from "../src/web/task-model";

const LABELS: ProcessDisplayLabels = {
  background: "Background",
  toolExecCommand: "Run",
  toolInputCommand: "Input",
  toolReadFile: "Read",
  toolWriteFile: "Write",
  toolEditFile: "Edit",
  toolRunSubagent: "Subagent",
  toolInputSubagent: "Subagent input",
  toolCall: "Tool",
};

function makeSession(overrides: Partial<TaskSessionInfo> = {}): TaskSessionInfo {
  return {
    sessionId: "session-2026-12-01-aaaa",
    title: "Demo",
    agentId: "a1",
    agentName: "Agent",
    source: "user",
    status: "idle",
    createdAt: "2026-12-01T00:00:00.000Z",
    lastActiveAt: "2026-12-01T00:00:00.000Z",
    tokens: { cacheRead: 0, cacheWrite: 0, output: 100, total: 100, requests: 1, cost: 0.01 },
    cpu: null,
    memory: null,
    processes: [],
    ...overrides,
  };
}

describe("task-model (pure MVVM Model layer)", () => {
  it("toggles sort direction on same key and defaults to desc on new key", () => {
    expect(toggleSort({ key: "status", dir: "desc" }, "status")).toEqual({
      key: "status",
      dir: "asc",
    });
    expect(toggleSort({ key: "status", dir: "asc" }, "tokens")).toEqual({
      key: "tokens",
      dir: "desc",
    });
  });

  it("sorts numeric metrics with unmeasured nulls always trailing", () => {
    const measuredLow = makeSession({ sessionId: "s-1", cpu: 5 });
    const measuredHigh = makeSession({ sessionId: "s-2", cpu: 40 });
    const unmeasured = makeSession({ sessionId: "s-3", cpu: null });

    const desc = [unmeasured, measuredLow, measuredHigh].sort((a, b) =>
      compareSessionsBySort(a, b, { key: "cpu", dir: "desc" }),
    );
    expect(desc.map((s) => s.sessionId)).toEqual(["s-2", "s-1", "s-3"]);

    const asc = [unmeasured, measuredHigh, measuredLow].sort((a, b) =>
      compareSessionsBySort(a, b, { key: "cpu", dir: "asc" }),
    );
    expect(asc.map((s) => s.sessionId)).toEqual(["s-1", "s-2", "s-3"]);
  });

  it("aggregates tokens and resources preserving null semantics", () => {
    const a = makeSession({
      tokens: { cacheRead: 1, cacheWrite: 2, output: 3, total: 6, requests: 1, cost: 0.02 },
      cpu: 10,
      memory: null,
    });
    const b = makeSession({
      tokens: { cacheRead: 4, cacheWrite: 5, output: 6, total: 15, requests: 2, cost: null },
      cpu: null,
      memory: 1024,
    });

    expect(sumSessionTokens([a, b])).toEqual({
      cacheRead: 5,
      cacheWrite: 7,
      output: 9,
      total: 21,
      requests: 3,
      cost: null,
    });
    expect(sumSessionResources([a, b])).toEqual({ cpu: 10, memory: 1024 });
    expect(sumSessionResources([makeSession()])).toEqual({ cpu: null, memory: null });
  });

  it("derives summary counts and idle pagination state from tree", () => {
    const running = makeSession({
      sessionId: "s-run",
      status: "running",
      processes: [
        {
          id: "p1",
          kind: "background",
          name: "vite",
          pid: 123,
          startedAt: "2026-12-01T00:00:00.000Z",
          status: "running",
          cpu: 1,
          memory: 10,
        },
      ],
    });
    const idle = makeSession({ sessionId: "s-idle", status: "idle" });
    const tree: TaskTreeResponse = {
      at: "2026-12-01T00:00:00.000Z",
      machine: "demo",
      tokens: { cacheRead: 0, cacheWrite: 0, output: 200, total: 200, requests: 2, cost: 0.02 },
      idleTotal: 12,
      users: [
        {
          userId: "u1",
          tokens: running.tokens,
          apps: [
            {
              projectId: "p",
              projectName: "Proj",
              workbenchId: "wb-1",
              agentId: "a",
              pageId: "pg",
              workbenchName: "wb",
              agentName: "Agent",
              tokens: running.tokens,
              sessions: [running],
            },
          ],
          sessions: [idle],
        },
      ],
    };

    const summary = deriveTaskSummary(tree, { key: "status", dir: "desc" }, DEFAULT_IDLE_LIMIT);
    expect(summary.runningCount).toBe(1);
    expect(summary.shownIdleCount).toBe(1);
    expect(summary.remainingIdleCount).toBe(11);
    expect(summary.totalSessionCount).toBe(13);
    expect(summary.canCollapseIdle).toBe(false);
    expect(summary.appCount).toBe(1);
    expect(summary.processCount).toBe(1);
    expect(hasActiveSessions(tree)).toBe(true);
    expect(shortSessionId("session-2026-12-01-9efce196")).toBe("9efce196");
  });

  it("formats tool and background process displays cleanly", () => {
    const tool: TaskProcessInfo = {
      id: "p1",
      kind: "tool",
      name: "write_file",
      detail: "docs/notes.md",
      description: "Update docs",
      pid: null,
      startedAt: "2026-12-01T00:00:00.000Z",
      status: "pending",
      cpu: null,
      memory: null,
    };
    expect(formatProcessDisplay(tool, LABELS)).toEqual({
      label: "Write",
      code: "docs/notes.md",
      subtitle: "Update docs",
    });
  });
});
