/**
 * Pure domain & view-state derivations for Task Manager (zero React, DOM, or host imports).
 * All sorting, aggregation, pagination counts, and display formatting live here so they can be
 * tested directly in plain Node/Vitest without mounting React or mocking browser APIs.
 */
import type { TaskProcessInfo, TaskSessionInfo, TaskTokens, TaskTreeResponse } from "../types";

export const DEFAULT_IDLE_LIMIT = 5;
export const IDLE_LIMIT_STEP = 10;

export type ViewMode = "flat" | "tree";
export type SortKey = "status" | "tokens" | "cpu" | "memory";
export type SortDir = "desc" | "asc";

export interface SortState {
  key: SortKey;
  dir: SortDir;
}

export interface TaskSummary {
  allShownSessions: readonly TaskSessionInfo[];
  runningCount: number;
  shownIdleCount: number;
  idleTotal: number;
  totalSessionCount: number;
  remainingIdleCount: number;
  canCollapseIdle: boolean;
  appCount: number;
  processCount: number;
}

export interface ProcessDisplayLabels {
  background: string;
  toolExecCommand: string;
  toolInputCommand: string;
  toolReadFile: string;
  toolWriteFile: string;
  toolEditFile: string;
  toolRunSubagent: string;
  toolInputSubagent: string;
  toolCall: string;
}

/** Toggles sort direction on the active key, or switches to a new key descending. */
export function toggleSort(prev: SortState, key: SortKey): SortState {
  return prev.key === key
    ? { key, dir: prev.dir === "desc" ? "asc" : "desc" }
    : { key, dir: "desc" };
}

/** Canonical chat route path for a session id. */
export function sessionChatPath(sessionId: string): string {
  return `/chat/${encodeURIComponent(sessionId)}`;
}

/** Short tail of a session id (`session-2026-11-25-16-15-22-9efce196` → `9efce196`). */
export function shortSessionId(sessionId: string): string {
  const dash = sessionId.lastIndexOf("-");
  return dash >= 0 && dash < sessionId.length - 1 ? sessionId.slice(dash + 1) : sessionId;
}

/** Extracts a non-empty linked subagent session id from a process entry, if any. */
export function subagentSessionIdOf(process: TaskProcessInfo): string | null {
  return process.subagentSessionId !== undefined &&
    process.subagentSessionId !== null &&
    process.subagentSessionId.length > 0
    ? process.subagentSessionId
    : null;
}

/** Sums the Token totals of a slice of Sessions (used for a user's direct-sessions group). */
export function sumSessionTokens(sessions: readonly TaskSessionInfo[]): TaskTokens {
  return {
    cacheRead: sessions.reduce((n, s) => n + s.tokens.cacheRead, 0),
    cacheWrite: sessions.reduce((n, s) => n + s.tokens.cacheWrite, 0),
    output: sessions.reduce((n, s) => n + s.tokens.output, 0),
    total: sessions.reduce((n, s) => n + s.tokens.total, 0),
    requests: sessions.reduce((n, s) => n + s.tokens.requests, 0),
    cost: sessions.every((s) => s.tokens.cost !== null)
      ? sessions.reduce((n, s) => n + (s.tokens.cost ?? 0), 0)
      : null,
  };
}

/** Sums measured CPU and memory across a slice of Sessions when at least one has a reading. */
export function sumSessionResources(sessions: readonly TaskSessionInfo[]): {
  cpu: number | null;
  memory: number | null;
} {
  const hasCpu = sessions.some((s) => s.cpu !== null);
  const hasMemory = sessions.some((s) => s.memory !== null);
  return {
    cpu: hasCpu ? sessions.reduce((n, s) => n + (s.cpu ?? 0), 0) : null,
    memory: hasMemory ? sessions.reduce((n, s) => n + (s.memory ?? 0), 0) : null,
  };
}

/** Default monitor order: running/compacting first, then most recently active. */
export function compareSessions(a: TaskSessionInfo, b: TaskSessionInfo): number {
  const rank = (s: TaskSessionInfo): number =>
    s.status === "running" ? 0 : s.status === "compacting" ? 1 : 2;
  return (
    rank(a) - rank(b) ||
    b.lastActiveAt.localeCompare(a.lastActiveAt) ||
    a.sessionId.localeCompare(b.sessionId)
  );
}

/** Compares two sessions according to the active column sort, falling back to `compareSessions`. */
export function compareSessionsBySort(
  a: TaskSessionInfo,
  b: TaskSessionInfo,
  sort: SortState,
): number {
  const rank = (s: TaskSessionInfo): number =>
    s.status === "running" ? 0 : s.status === "compacting" ? 1 : 2;
  if (sort.key === "status") {
    const diff = sort.dir === "desc" ? rank(a) - rank(b) : rank(b) - rank(a);
    if (diff !== 0) return diff;
    return sort.dir === "desc"
      ? b.lastActiveAt.localeCompare(a.lastActiveAt) || a.sessionId.localeCompare(b.sessionId)
      : a.lastActiveAt.localeCompare(b.lastActiveAt) || a.sessionId.localeCompare(b.sessionId);
  }
  if (sort.key === "tokens") {
    const diff =
      sort.dir === "desc" ? b.tokens.total - a.tokens.total : a.tokens.total - b.tokens.total;
    return diff !== 0 ? diff : compareSessions(a, b);
  }
  if (sort.key === "cpu") {
    if (a.cpu === null && b.cpu === null) return compareSessions(a, b);
    if (a.cpu === null) return 1;
    if (b.cpu === null) return -1;
    const diff = sort.dir === "desc" ? b.cpu - a.cpu : a.cpu - b.cpu;
    return diff !== 0 ? diff : compareSessions(a, b);
  }
  if (a.memory === null && b.memory === null) return compareSessions(a, b);
  if (a.memory === null) return 1;
  if (b.memory === null) return -1;
  const diff = sort.dir === "desc" ? b.memory - a.memory : a.memory - b.memory;
  return diff !== 0 ? diff : compareSessions(a, b);
}

/** Whether any session in the tree is currently active (`running` or `compacting`). */
export function hasActiveSessions(tree: TaskTreeResponse | null): boolean {
  return (
    tree?.users.some(
      (u) =>
        u.apps.some((a) => a.sessions.some((s) => s.status !== "idle")) ||
        u.sessions.some((s) => s.status !== "idle"),
    ) ?? false
  );
}

/** Derives flattened sorted sessions, counts, and idle-pagination flags from a task tree. */
export function deriveTaskSummary(
  tree: TaskTreeResponse,
  sort: SortState,
  idleLimit: number,
): TaskSummary {
  const allShownSessions = tree.users
    .flatMap((u) => [...u.apps.flatMap((a) => a.sessions), ...u.sessions])
    .sort((a, b) => compareSessionsBySort(a, b, sort));
  const runningCount = allShownSessions.filter((s) => s.status !== "idle").length;
  const shownIdleCount = allShownSessions.filter((s) => s.status === "idle").length;
  const idleTotal = tree.idleTotal ?? shownIdleCount;
  const totalSessionCount = runningCount + idleTotal;
  const remainingIdleCount = Math.max(0, idleTotal - shownIdleCount);
  const canCollapseIdle = idleLimit > DEFAULT_IDLE_LIMIT && shownIdleCount > DEFAULT_IDLE_LIMIT;
  const appCount = tree.users.reduce((n, u) => n + u.apps.length, 0);
  const processCount = allShownSessions.reduce((n, s) => n + s.processes.length, 0);

  return {
    allShownSessions,
    runningCount,
    shownIdleCount,
    idleTotal,
    totalSessionCount,
    remainingIdleCount,
    canCollapseIdle,
    appCount,
    processCount,
  };
}

/** Formats a process or tool-call entry into a semantic label, primary code text, and subtitle. */
export function formatProcessDisplay(
  process: TaskProcessInfo,
  labels: ProcessDisplayLabels,
): { label: string; code: string; subtitle?: string } {
  if (process.kind === "background") {
    return { label: labels.background, code: process.name };
  }
  const toolLabels: Readonly<Record<string, string>> = {
    exec_command: labels.toolExecCommand,
    input_command: labels.toolInputCommand,
    read_file: labels.toolReadFile,
    write_file: labels.toolWriteFile,
    edit_file: labels.toolEditFile,
    run_subagent: labels.toolRunSubagent,
    input_subagent: labels.toolInputSubagent,
  };
  const label = toolLabels[process.name] ?? labels.toolCall;
  if (process.detail !== undefined && process.detail.length > 0) {
    return {
      label,
      code: process.detail,
      ...(process.description !== undefined &&
      process.description.length > 0 &&
      process.description !== process.detail
        ? { subtitle: process.description }
        : {}),
    };
  }
  if (process.description !== undefined && process.description.length > 0) {
    return { label, code: process.description };
  }
  return { label, code: process.name };
}
