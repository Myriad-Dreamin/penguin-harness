/**
 * Task Manager ViewModel (`useTaskManagerVm`): the single owner of server I/O, SSE subscription,
 * active polling, and imperative commands (navigation, clipboard, session kill, process signals).
 *
 * Keeps `task-manager-page.tsx` a pure presentational Semantic HTML view with zero API or side-
 * effect imports.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toastSuccess } from "@prismshadow/penguin-ui";
import {
  apiErrorText,
  navigate,
  subscribeUserEvents,
  toastApiError,
} from "@prismshadow/penguin-web-plugin";
import type { TaskProcessSignal, TaskTreeResponse } from "../types";
import { getTaskTree, killTaskSession, signalTaskProcess } from "./api";
import { S } from "./strings";
import { touchesTaskTree } from "./task-format";
import {
  DEFAULT_IDLE_LIMIT,
  IDLE_LIMIT_STEP,
  deriveTaskSummary,
  hasActiveSessions,
  sessionChatPath,
  toggleSort,
  type SortKey,
  type SortState,
  type TaskSummary,
  type ViewMode,
} from "./task-model";

interface Loaded {
  tree: TaskTreeResponse | null;
  error: string | null;
}

export interface TaskManagerActions {
  refresh: () => void;
  openSession: (sessionId: string) => void;
  openSessionInNewTab: (sessionId: string) => void;
  copyText: (text: string, toastMessage: string) => void;
  killSession: (sessionId: string) => void;
  signalProcess: (
    sessionId: string,
    processId: string,
    signal: TaskProcessSignal,
    isRemoveExited?: boolean,
  ) => void;
}

export interface TaskManagerVm {
  tree: TaskTreeResponse | null;
  error: string | null;
  summary: TaskSummary | null;
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
  sort: SortState;
  onSort: (key: SortKey) => void;
  loadingMore: boolean;
  expandIdle: () => void;
  collapseIdle: () => void;
  retry: () => void;
  actions: TaskManagerActions;
}

export function useTaskManagerVm(): TaskManagerVm {
  const [state, setState] = useState<Loaded>({ tree: null, error: null });
  const [idleLimit, setIdleLimit] = useState(DEFAULT_IDLE_LIMIT);
  const [loadingMore, setLoadingMore] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>("flat");
  const [sort, setSort] = useState<SortState>({ key: "status", dir: "desc" });

  const idleLimitRef = useRef(idleLimit);
  idleLimitRef.current = idleLimit;
  const mounted = useRef(true);
  const inFlight = useRef(false);
  const dirty = useRef(false);

  const read = useCallback(() => {
    if (!mounted.current) return;
    if (inFlight.current) {
      dirty.current = true;
      return;
    }
    inFlight.current = true;
    setState((prev) => (prev.error === null ? prev : { ...prev, error: null }));
    getTaskTree(idleLimitRef.current)
      .then((tree) => {
        if (mounted.current) setState({ tree, error: null });
      })
      .catch((err: unknown) => {
        if (!mounted.current) return;
        const text = apiErrorText(err);
        setState((prev) => {
          if (prev.tree === null) return { tree: null, error: text };
          toastApiError(err, { text: S.tasks.loadFailed(text) });
          return prev;
        });
      })
      .finally(() => {
        inFlight.current = false;
        if (mounted.current && dirty.current) {
          dirty.current = false;
          read();
        } else if (mounted.current) {
          setLoadingMore(false);
        }
      });
  }, []);

  const expandIdle = useCallback(() => {
    const next = idleLimitRef.current + IDLE_LIMIT_STEP;
    idleLimitRef.current = next;
    setIdleLimit(next);
    setLoadingMore(true);
    read();
  }, [read]);

  const collapseIdle = useCallback(() => {
    idleLimitRef.current = DEFAULT_IDLE_LIMIT;
    setIdleLimit(DEFAULT_IDLE_LIMIT);
    setLoadingMore(true);
    read();
  }, [read]);

  const onSort = useCallback((key: SortKey) => {
    setSort((prev) => toggleSort(prev, key));
  }, []);

  useEffect(() => {
    mounted.current = true;
    read();
    const isPageVisible = () =>
      typeof document === "undefined" || document.visibilityState !== "hidden";
    const unsubscribe = subscribeUserEvents((ev) => {
      if (isPageVisible() && touchesTaskTree(ev)) read();
    });
    const onVisibilityChange = () => {
      if (isPageVisible()) read();
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }
    return () => {
      mounted.current = false;
      dirty.current = false;
      unsubscribe();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
    };
  }, [read]);

  const active = hasActiveSessions(state.tree);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (typeof document === "undefined" || document.visibilityState !== "hidden") {
        read();
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [active, read]);

  const actions = useMemo<TaskManagerActions>(
    () => ({
      refresh: read,
      openSession: (sessionId) => {
        navigate(sessionChatPath(sessionId));
      },
      openSessionInNewTab: (sessionId) => {
        if (typeof window !== "undefined") {
          window.open(sessionChatPath(sessionId), "_blank", "noopener,noreferrer");
        }
      },
      copyText: (text, toastMessage) => {
        if (typeof navigator !== "undefined" && navigator.clipboard !== undefined) {
          void navigator.clipboard.writeText(text);
        }
        toastSuccess(toastMessage);
      },
      killSession: (sessionId) => {
        killTaskSession(sessionId)
          .then(() => {
            toastSuccess(S.tasks.killedSession);
            read();
          })
          .catch((err: unknown) => {
            toastApiError(err, { text: S.tasks.killSessionFailed(apiErrorText(err)) });
          });
      },
      signalProcess: (sessionId, processId, signal, isRemoveExited = false) => {
        signalTaskProcess(sessionId, processId, signal)
          .then(() => {
            toastSuccess(
              isRemoveExited ? S.tasks.removedExitedProcess : S.tasks.sentProcessSignal(signal),
            );
            read();
          })
          .catch((err: unknown) => {
            toastApiError(err, { text: S.tasks.signalProcessFailed(apiErrorText(err)) });
          });
      },
    }),
    [read],
  );

  const summary = useMemo(
    () => (state.tree === null ? null : deriveTaskSummary(state.tree, sort, idleLimit)),
    [state.tree, sort, idleLimit],
  );

  return {
    tree: state.tree,
    error: state.error,
    summary,
    viewMode,
    setViewMode,
    sort,
    onSort,
    loadingMore,
    expandIdle,
    collapseIdle,
    retry: read,
    actions,
  };
}
