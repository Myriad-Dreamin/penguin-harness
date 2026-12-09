/**
 * Semantic table row components for Task Manager (`AppGroup`, `DirectSessionsGroup`, `SessionRow`,
 * `ProcessRow`, and shared `MetricCells`). Pure presentational components consuming `actions`
 * from `useTaskManagerVm()`.
 */
import { useState, type ReactNode } from "react";
import {
  Chevron,
  ContextMenu,
  GlyphIcon,
  ICONS,
  ICON_SIZE,
  MenuItem,
  MenuSeparator,
  Pill,
  StatusIcon,
  TableCell,
  TableRow,
} from "@prismshadow/penguin-ui";
import { formatBytes } from "@prismshadow/penguin-web-plugin";
import type {
  TaskAppInfo,
  TaskProcessInfo,
  TaskProcessSignal,
  TaskSessionInfo,
  TaskTokens,
} from "../types";
import { S } from "./strings";
import { formatCpu, formatMemory, formatTokens } from "./task-format";
import {
  compareSessionsBySort,
  formatProcessDisplay,
  shortSessionId,
  subagentSessionIdOf,
  sumSessionResources,
  sumSessionTokens,
  type SortState,
} from "./task-model";
import {
  copyToClipboard,
  openSessionRoute,
  openSessionTab,
  type TaskManagerCommands,
} from "./use-task-manager-vm";
import styles from "./task-rows.module.css";

/** Shared 4 trailing metric `<td>` cells (`Status`, `Tokens`, `CPU`, `Memory`). */
function MetricCells({
  statusCell,
  tokensText,
  tokensTone = "muted",
  cpu,
  memory,
}: {
  statusCell: ReactNode;
  tokensText: string;
  tokensTone?: "primary" | "muted" | "subtle";
  cpu: number | null;
  memory: number | null;
}) {
  const unmeasured = S.tasks.unmeasured;
  const tokensClass =
    tokensTone === "primary"
      ? styles.metricPrimary
      : tokensTone === "subtle"
        ? styles.metricSubtle
        : styles.metricMuted;
  return (
    <>
      <TableCell align="right" nowrap>
        {statusCell}
      </TableCell>
      <TableCell numeric nowrap>
        <code className={tokensClass}>{tokensText}</code>
      </TableCell>
      <TableCell numeric nowrap>
        <code className={styles.metricMuted}>{formatCpu(cpu, unmeasured)}</code>
      </TableCell>
      <TableCell numeric nowrap>
        <code className={styles.metricMuted}>{formatMemory(memory, formatBytes, unmeasured)}</code>
      </TableCell>
    </>
  );
}

/** Level 2 (`app`): one workbench page and the Sessions it opened. */
export function AppGroup({
  app,
  sort,
  commands,
}: {
  app: TaskAppInfo;
  sort: SortState;
  commands: TaskManagerCommands;
}) {
  const resources = sumSessionResources(app.sessions);
  const sorted = [...app.sessions].sort((a, b) => compareSessionsBySort(a, b, sort));
  return (
    <SessionGroup
      icon={ICONS.appWindow}
      title={app.workbenchName}
      meta={S.tasks.appMeta(app.projectName ?? app.projectId, app.agentName)}
      tokens={app.tokens}
      cpu={resources.cpu}
      memory={resources.memory}
      sessions={sorted}
      commands={commands}
    />
  );
}

/** Level 2 (`app` sibling): Sessions under a user that no workbench page opened. */
export function DirectSessionsGroup({
  sessions,
  sort,
  commands,
}: {
  sessions: readonly TaskSessionInfo[];
  sort: SortState;
  commands: TaskManagerCommands;
}) {
  const resources = sumSessionResources(sessions);
  const sorted = [...sessions].sort((a, b) => compareSessionsBySort(a, b, sort));
  return (
    <SessionGroup
      icon={ICONS.bubbleLines}
      title={S.tasks.directSessions}
      tokens={sumSessionTokens(sessions)}
      cpu={resources.cpu}
      memory={resources.memory}
      sessions={sorted}
      commands={commands}
    />
  );
}

function SessionGroup({
  icon,
  title,
  meta,
  tokens,
  cpu,
  memory,
  sessions,
  commands,
}: {
  icon: string;
  title: string;
  meta?: string;
  tokens: TaskTokens;
  cpu: number | null;
  memory: number | null;
  sessions: readonly TaskSessionInfo[];
  commands: TaskManagerCommands;
}) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <TableRow>
        <TableCell>
          <div className={styles.leadCell} data-indent="group">
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen((prev) => !prev)}
              className={styles.cellBtn}
            >
              <span className={styles.muted}>
                <Chevron open={open} size={12} />
              </span>
              <GlyphIcon d={icon} size={ICON_SIZE.inlineGlyph} className={styles.muted} />
              <strong className={`${styles.groupTitle} ${styles.truncate}`}>{title}</strong>
              {meta !== undefined && (
                <span className={`${styles.muted} ${styles.truncate}`}>{meta}</span>
              )}
            </button>
          </div>
        </TableCell>
        <MetricCells
          statusCell={
            <span className={styles.subtle}>{S.tasks.userSessions(sessions.length)}</span>
          }
          tokensText={formatTokens(tokens.total)}
          cpu={cpu}
          memory={memory}
        />
      </TableRow>
      {open &&
        sessions.map((session) => (
          <SessionRow key={session.sessionId} session={session} commands={commands} />
        ))}
    </>
  );
}

/** Level 3 (`session` row) + optional expanded Level 4 process rows. */
export function SessionRow({
  session,
  flat,
  commands,
}: {
  session: TaskSessionInfo;
  flat?: boolean;
  commands: TaskManagerCommands;
}) {
  const [open, setOpen] = useState(false);
  const words = S.tasks;
  const hasProcesses = session.processes.length > 0;
  const title = session.title ?? words.untitledSession;
  const status =
    session.status === "running"
      ? { text: words.running, tone: "success" as const, icon: "running" as const }
      : session.status === "compacting"
        ? { text: words.compacting, tone: "attention" as const, icon: "waiting" as const }
        : { text: words.idle, tone: "neutral" as const, icon: "done" as const };

  const toggleProcesses = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next) commands.refresh();
      return next;
    });
  };

  return (
    <>
      <ContextMenu
        label={title}
        items={(close) => {
          const run = (fn: () => void) => () => {
            close();
            fn();
          };
          return (
            <>
              <MenuItem
                glyph={ICONS.bubbleLines}
                label={words.openSession}
                onSelect={run(() => openSessionRoute(session.sessionId))}
              />
              <MenuItem
                glyph={ICONS.externalLink}
                label={words.openInNewTab}
                onSelect={run(() => openSessionTab(session.sessionId))}
              />
              {hasProcesses && (
                <MenuItem
                  glyph={ICONS.terminalPrompt}
                  label={open ? words.collapseProcesses : words.expandProcesses}
                  onSelect={run(toggleProcesses)}
                />
              )}
              <MenuSeparator />
              <MenuItem
                glyph={ICONS.copy}
                label={words.copySessionId}
                onSelect={run(() => copyToClipboard(session.sessionId, words.copiedSessionId))}
              />
              <MenuSeparator />
              <MenuItem
                glyph={ICONS.archive}
                label={words.killSession}
                danger
                onSelect={run(() => commands.killSession(session.sessionId))}
              />
            </>
          );
        }}
      >
        {(target) => (
          <TableRow ref={target.ref} {...target.props}>
            <TableCell>
              <div className={styles.leadCell} data-indent={flat ? undefined : "session"}>
                {hasProcesses ? (
                  <button
                    type="button"
                    data-testid="toggle-session-processes"
                    aria-expanded={open}
                    aria-label={words.toggleProcesses}
                    data-tooltip={words.toggleProcesses}
                    onClick={toggleProcesses}
                    className={styles.toggleBtn}
                  >
                    <Chevron open={open} size={12} />
                  </button>
                ) : (
                  <span aria-hidden className={styles.toggleSlot} />
                )}
                <button
                  type="button"
                  data-testid="task-session-row"
                  data-session-id={session.sessionId}
                  onClick={() => {
                    if (target.consumeLongPressClick()) return;
                    openSessionRoute(session.sessionId);
                  }}
                  className={styles.cellBtn}
                >
                  <StatusIcon state={status.icon} size="sm" />
                  <code className={styles.sessionId}>{shortSessionId(session.sessionId)}</code>
                  <strong className={styles.sessionTitle}>{title}</strong>
                  <span className={`${styles.muted} ${styles.truncate}`}>
                    {`${session.agentName} (${words.sourceLabel(session.source)})`}
                  </span>
                  {hasProcesses && (
                    <code className={styles.processBadge}>
                      [{words.processCount(session.processes.length)}]
                    </code>
                  )}
                </button>
              </div>
            </TableCell>
            <MetricCells
              statusCell={<Pill tone={status.tone}>{status.text}</Pill>}
              tokensText={formatTokens(session.tokens.total)}
              tokensTone="primary"
              cpu={session.cpu}
              memory={session.memory}
            />
          </TableRow>
        )}
      </ContextMenu>
      {open &&
        hasProcesses &&
        session.processes.map((process) => (
          <ProcessRow
            key={process.id}
            sessionId={session.sessionId}
            process={process}
            commands={commands}
          />
        ))}
    </>
  );
}

/** Level 4 (`process` row) aligned to the same native `<table>` columns. */
function ProcessRow({
  sessionId,
  process,
  commands,
}: {
  sessionId: string;
  process: TaskProcessInfo;
  commands: TaskManagerCommands;
}) {
  const words = S.tasks;
  const status =
    process.status === "running"
      ? { text: words.running, tone: "success" as const, icon: "running" as const }
      : process.status === "pending"
        ? { text: words.pending, tone: "attention" as const, icon: "waiting" as const }
        : { text: words.exited, tone: "neutral" as const, icon: "done" as const };
  const display = formatProcessDisplay(process, words);
  const fullTitle =
    display.subtitle !== undefined ? `${display.code} — ${display.subtitle}` : display.code;
  const subagentSessionId = subagentSessionIdOf(process);

  const signalItems: readonly {
    signal: TaskProcessSignal;
    glyph: string;
    label: string;
    danger?: boolean;
  }[] = [
    { signal: "SIGTERM", glyph: ICONS.stopCircle, label: words.signalSigterm },
    { signal: "SIGINT", glyph: ICONS.zap, label: words.signalSigint },
    { signal: "SIGHUP", glyph: ICONS.refresh, label: words.signalSighup },
    { signal: "SIGKILL", glyph: ICONS.trash, label: words.signalSigkill, danger: true },
  ];

  return (
    <ContextMenu
      label={display.code}
      items={(close) => {
        const run = (fn: () => void) => () => {
          close();
          fn();
        };
        return (
          <>
            {subagentSessionId !== null && (
              <>
                <MenuItem
                  glyph={ICONS.bubbleLines}
                  label={words.openSession}
                  onSelect={run(() => openSessionRoute(subagentSessionId))}
                />
                <MenuItem
                  glyph={ICONS.externalLink}
                  label={words.openInNewTab}
                  onSelect={run(() => openSessionTab(subagentSessionId))}
                />
                <MenuSeparator />
              </>
            )}
            {process.status !== "exited" ? (
              signalItems.map((item) => (
                <MenuItem
                  key={item.signal}
                  glyph={item.glyph}
                  label={item.label}
                  danger={item.danger}
                  onSelect={run(() => commands.signalProcess(sessionId, process.id, item.signal))}
                />
              ))
            ) : (
              <MenuItem
                glyph={ICONS.trash}
                label={words.removeExitedProcess}
                danger
                onSelect={run(() => commands.signalProcess(sessionId, process.id, "SIGTERM", true))}
              />
            )}
            <MenuSeparator />
            <MenuItem
              glyph={ICONS.copy}
              label={words.copyProcessCommand}
              onSelect={run(() => copyToClipboard(display.code, words.copiedProcessCommand))}
            />
            {process.pid !== null && (
              <MenuItem
                glyph={ICONS.hash}
                label={words.copyProcessPid}
                onSelect={run(() => copyToClipboard(String(process.pid), words.copiedProcessPid))}
              />
            )}
          </>
        );
      }}
    >
      {(target) => {
        const lead = (
          <>
            <StatusIcon state={status.icon} size="xs" />
            <span className={styles.processKind}>{display.label}</span>
            {subagentSessionId !== null && (
              <code className={styles.sessionId}>{shortSessionId(subagentSessionId)}</code>
            )}
            <code className={styles.processCode}>{display.code}</code>
            {display.subtitle !== undefined && (
              <span className={`${styles.subtle} ${styles.truncate}`}>— {display.subtitle}</span>
            )}
            {process.pid !== null && (
              <code className={styles.sessionId}>{words.pid(process.pid)}</code>
            )}
          </>
        );
        return (
          <TableRow
            muted
            ref={target.ref}
            {...target.props}
            data-testid="task-process-row"
            data-process-id={process.id}
            data-subagent-session-id={subagentSessionId ?? undefined}
            title={fullTitle}
            className={styles.processRow}
          >
            <TableCell>
              <div className={styles.leadCell} data-indent="process">
                {subagentSessionId !== null ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (target.consumeLongPressClick()) return;
                      openSessionRoute(subagentSessionId);
                    }}
                    className={styles.cellBtn}
                  >
                    {lead}
                  </button>
                ) : (
                  <div className={styles.cellStatic}>{lead}</div>
                )}
              </div>
            </TableCell>
            <MetricCells
              statusCell={<Pill tone={status.tone}>{status.text}</Pill>}
              tokensText={words.unmeasured}
              tokensTone="subtle"
              cpu={process.cpu}
              memory={process.memory}
            />
          </TableRow>
        );
      }}
    </ContextMenu>
  );
}
