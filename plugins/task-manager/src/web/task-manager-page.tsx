/**
 * Task Manager View (`TaskManagerPage`): pure Semantic-First HTML presentation (`<table>`,
 * `<th scope="col" aria-sort>`, `<tfoot>`, `<dl>`, `<code>`, `<strong>`, `<button>`).
 *
 * Holds no API calls, SSE subscriptions, or imperative side effects — all state and commands come
 * from `useTaskManagerVm()`, while pure sorting and aggregation live in `task-model.ts`.
 */
import { useState } from "react";
import {
  Button,
  Card,
  Chevron,
  ChevronFlip,
  ContextMenu,
  EmptyState,
  GlyphIcon,
  ICONS,
  ICON_SIZE,
  Inline,
  MenuItem,
  MenuSeparator,
  PageFrame,
  PageHeader,
  Pill,
  Segmented,
  Skeleton,
  Stack,
  StatusIcon,
  Table,
  TableBody,
  TableCell,
  TableFoot,
  TableHead,
  TableHeaderCell,
  TableRow,
  VisuallyHidden,
} from "@prismshadow/penguin-ui";
import { formatBytes } from "@prismshadow/penguin-web-plugin";
import type {
  TaskAppInfo,
  TaskProcessInfo,
  TaskSessionInfo,
  TaskTokens,
  TaskUserInfo,
} from "../types";
import { S } from "./strings";
import { formatCost, formatCpu, formatMemory, formatTokens } from "./task-format";
import {
  compareSessions,
  compareSessionsBySort,
  formatProcessDisplay,
  shortSessionId,
  subagentSessionIdOf,
  sumSessionResources,
  sumSessionTokens,
  type SortDir,
  type SortKey,
  type SortState,
} from "./task-model";
import { useTaskManagerVm, type TaskManagerActions } from "./use-task-manager-vm";
import styles from "./task-manager-page.module.css";

export { compareSessions, compareSessionsBySort };
export type { SortDir, SortKey, SortState };

export function TaskManagerPage() {
  const vm = useTaskManagerVm();
  const words = S.tasks;

  const viewSwitcher = (
    <Segmented
      cols={2}
      value={vm.viewMode}
      onChange={vm.setViewMode}
      options={[
        { value: "flat", label: words.viewFlat },
        { value: "tree", label: words.viewTree },
      ]}
    />
  );

  if (vm.tree === null || vm.summary === null) {
    return (
      <PageFrame width="xl">
        <PageHeader title={words.title} info={words.info} actions={viewSwitcher} />
        {vm.error !== null ? (
          <EmptyState
            title={words.loadFailed(vm.error)}
            action={
              <Button size="sm" onClick={vm.retry}>
                {words.retry}
              </Button>
            }
          />
        ) : (
          <Stack gap="sm" aria-busy>
            <VisuallyHidden>{words.loading}</VisuallyHidden>
            <Skeleton size="bar" />
            <Skeleton size="panel" />
          </Stack>
        )}
      </PageFrame>
    );
  }

  const { tree, summary } = vm;

  return (
    <PageFrame width="xl">
      <PageHeader title={words.title} info={words.info} actions={viewSwitcher} />
      <Stack gap="md">
        <Card as="section" padding="sm" aria-label={words.machine}>
          <div className={styles.summaryBar}>
            <Inline wrap align="center" gap="sm">
              <GlyphIcon d={ICONS.server} size={ICON_SIZE.inlineGlyph} tone="muted" />
              <span className={styles.muted}>{words.machine}</span>
              <code className={styles.summaryValue}>{tree.machine}</code>
              <span className={styles.subtle}>
                {words.machineSummary(tree.users.length, summary.appCount)}
              </span>
            </Inline>
            <dl className={styles.summaryList}>
              <div className={styles.summaryItem}>
                <dt>{words.totalTokens}</dt>
                <dd>
                  <strong className={styles.summaryValue}>{formatTokens(tree.tokens.total)}</strong>
                  <span className={styles.subtle}>
                    ({words.requestCount(tree.tokens.requests)})
                  </span>
                </dd>
              </div>
              <div className={styles.summaryItem}>
                <dt>{words.totalCost}</dt>
                <dd>
                  <strong className={styles.summaryValue}>
                    {formatCost(tree.tokens.cost, words.unmeasured)}
                  </strong>
                </dd>
              </div>
              <div className={styles.summaryItem}>
                <dt>{words.sessionCount}</dt>
                <dd>
                  <strong className={styles.summaryValue}>{summary.totalSessionCount}</strong>
                  <span className={styles.subtle}>
                    ({words.processCount(summary.processCount)})
                  </span>
                </dd>
              </div>
            </dl>
          </div>
        </Card>
        {summary.allShownSessions.length === 0 ? (
          <EmptyState title={words.empty} description={words.emptyHint} />
        ) : vm.viewMode === "flat" ? (
          <FlatSessionTable
            sessions={summary.allShownSessions}
            runningCount={summary.runningCount}
            shownIdleCount={summary.shownIdleCount}
            idleTotal={summary.idleTotal}
            sort={vm.sort}
            onSort={vm.onSort}
            remainingIdleCount={summary.remainingIdleCount}
            canCollapseIdle={summary.canCollapseIdle}
            loadingMore={vm.loadingMore}
            onExpandIdle={vm.expandIdle}
            onCollapseIdle={vm.collapseIdle}
            actions={vm.actions}
          />
        ) : (
          <Stack gap="md">
            {tree.users.map((user, index) => (
              <UserSection
                key={user.userId}
                machine={tree.machine}
                user={user}
                sort={vm.sort}
                onSort={vm.onSort}
                remainingIdleCount={
                  index === tree.users.length - 1 ? summary.remainingIdleCount : 0
                }
                canCollapseIdle={index === tree.users.length - 1 ? summary.canCollapseIdle : false}
                loadingMore={vm.loadingMore}
                onExpandIdle={vm.expandIdle}
                onCollapseIdle={vm.collapseIdle}
                actions={vm.actions}
              />
            ))}
          </Stack>
        )}
      </Stack>
    </PageFrame>
  );
}

/** Sortable metric `<th scope="col" aria-sort="…">` headers shared by flat and tree tables. */
function MetricSortHeaders({ sort, onSort }: { sort: SortState; onSort: (key: SortKey) => void }) {
  const words = S.tasks;
  const cols: readonly { key: SortKey; label: string }[] = [
    { key: "status", label: words.colStatus },
    { key: "tokens", label: words.colTokens },
    { key: "cpu", label: words.colCpu },
    { key: "memory", label: words.colMemory },
  ];
  return (
    <>
      {cols.map((col) => (
        <TableHeaderCell
          key={col.key}
          align="right"
          sort={sort.key === col.key ? sort.dir : "none"}
          onSort={() => onSort(col.key)}
          sortTestId={`sort-${col.key}`}
        >
          {col.label}
        </TableHeaderCell>
      ))}
    </>
  );
}

/** Semantic `<tfoot>` trailing row for expanding or collapsing additional idle sessions. */
function IdleMoreFooter({
  remainingIdleCount,
  canCollapseIdle,
  loadingMore,
  onExpandIdle,
  onCollapseIdle,
  flat,
}: {
  remainingIdleCount: number;
  canCollapseIdle: boolean;
  loadingMore: boolean;
  onExpandIdle: () => void;
  onCollapseIdle: () => void;
  flat?: boolean;
}) {
  const words = S.tasks;
  if (remainingIdleCount <= 0 && !canCollapseIdle) return null;
  return (
    <TableFoot>
      <TableRow>
        <TableCell colSpan={5}>
          <div className={styles.footerBar}>
            {remainingIdleCount > 0 ? (
              <>
                <button
                  type="button"
                  data-testid="expand-idle-sessions"
                  disabled={loadingMore}
                  onClick={onExpandIdle}
                  className={styles.footerBtn}
                >
                  <span
                    aria-hidden
                    className={styles.toggleSlot}
                    data-indent={flat ? undefined : "session"}
                  >
                    <Chevron open size={12} />
                  </span>
                  <span>{words.showMoreIdle(remainingIdleCount)}</span>
                </button>
                {canCollapseIdle && (
                  <button
                    type="button"
                    data-testid="collapse-idle-sessions"
                    disabled={loadingMore}
                    onClick={onCollapseIdle}
                    className={styles.footerSecondary}
                  >
                    {words.showLessIdle}
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                data-testid="collapse-idle-sessions"
                disabled={loadingMore}
                onClick={onCollapseIdle}
                className={styles.footerBtn}
              >
                <span aria-hidden className={styles.toggleSlot}>
                  <ChevronFlip up size={12} />
                </span>
                <span>{words.showLessIdle}</span>
              </button>
            )}
          </div>
        </TableCell>
      </TableRow>
    </TableFoot>
  );
}

/** Default flat view: one semantic `<table>` of sessions with native column alignment. */
function FlatSessionTable({
  sessions,
  runningCount,
  shownIdleCount,
  idleTotal,
  sort,
  onSort,
  remainingIdleCount,
  canCollapseIdle,
  loadingMore,
  onExpandIdle,
  onCollapseIdle,
  actions,
}: {
  sessions: readonly TaskSessionInfo[];
  runningCount: number;
  shownIdleCount: number;
  idleTotal: number;
  sort: SortState;
  onSort: (key: SortKey) => void;
  remainingIdleCount: number;
  canCollapseIdle: boolean;
  loadingMore: boolean;
  onExpandIdle: () => void;
  onCollapseIdle: () => void;
  actions: TaskManagerActions;
}) {
  const words = S.tasks;
  return (
    <Table size="md" caption={words.sessionCount}>
      <TableHead>
        <TableHeaderCell>
          <Inline align="center" gap="sm">
            <GlyphIcon d={ICONS.bubbleLines} size={ICON_SIZE.inlineGlyph} tone="muted" />
            <strong className={styles.tableTitle}>{words.sessionCount}</strong>
            <span className={styles.subtle}>
              ({words.sessionBreakdown(runningCount, shownIdleCount, idleTotal)})
            </span>
          </Inline>
        </TableHeaderCell>
        <MetricSortHeaders sort={sort} onSort={onSort} />
      </TableHead>
      <TableBody>
        {sessions.map((session) => (
          <SessionRow key={session.sessionId} session={session} flat actions={actions} />
        ))}
      </TableBody>
      <IdleMoreFooter
        remainingIdleCount={remainingIdleCount}
        canCollapseIdle={canCollapseIdle}
        loadingMore={loadingMore}
        onExpandIdle={onExpandIdle}
        onCollapseIdle={onCollapseIdle}
        flat
      />
    </Table>
  );
}

/** Level 1 (`machine > user`): one semantic `<table>` per user, grouped by app/direct sessions. */
function UserSection({
  machine,
  user,
  sort,
  onSort,
  remainingIdleCount,
  canCollapseIdle,
  loadingMore,
  onExpandIdle,
  onCollapseIdle,
  actions,
}: {
  machine: string;
  user: TaskUserInfo;
  sort: SortState;
  onSort: (key: SortKey) => void;
  remainingIdleCount: number;
  canCollapseIdle: boolean;
  loadingMore: boolean;
  onExpandIdle: () => void;
  onCollapseIdle: () => void;
  actions: TaskManagerActions;
}) {
  const words = S.tasks;
  const sessionCount =
    user.apps.reduce((n, app) => n + app.sessions.length, 0) + user.sessions.length;
  return (
    <Table size="md" caption={`${machine} / ${user.userId}`}>
      <TableHead>
        <TableHeaderCell>
          <Inline align="center" gap="sm">
            <GlyphIcon d={ICONS.user} size={ICON_SIZE.inlineGlyph} tone="muted" />
            <code className={styles.muted}>{machine}</code>
            <span className={styles.subtle}>&gt;</span>
            <strong className={styles.monoStrong}>{user.userId}</strong>
            <span className={styles.subtle}>({words.userSessions(sessionCount)})</span>
          </Inline>
        </TableHeaderCell>
        <MetricSortHeaders sort={sort} onSort={onSort} />
      </TableHead>
      <TableBody>
        {user.apps.map((app) => (
          <AppGroup
            key={`${app.projectId}/${app.agentId}/${app.pageId}`}
            app={app}
            sort={sort}
            actions={actions}
          />
        ))}
        {user.sessions.length > 0 && (
          <DirectSessionsGroup sessions={user.sessions} sort={sort} actions={actions} />
        )}
      </TableBody>
      <IdleMoreFooter
        remainingIdleCount={remainingIdleCount}
        canCollapseIdle={canCollapseIdle}
        loadingMore={loadingMore}
        onExpandIdle={onExpandIdle}
        onCollapseIdle={onCollapseIdle}
      />
    </Table>
  );
}

/** Level 2 (`app`): one workbench page and the Sessions it opened. */
function AppGroup({
  app,
  sort,
  actions,
}: {
  app: TaskAppInfo;
  sort: SortState;
  actions: TaskManagerActions;
}) {
  const words = S.tasks;
  const resources = sumSessionResources(app.sessions);
  const sortedSessions = [...app.sessions].sort((a, b) => compareSessionsBySort(a, b, sort));
  return (
    <SessionGroup
      icon={ICONS.appWindow}
      title={app.workbenchName}
      meta={words.appMeta(app.projectName ?? app.projectId, app.agentName)}
      tokens={app.tokens}
      cpu={resources.cpu}
      memory={resources.memory}
      sessions={sortedSessions}
      actions={actions}
    />
  );
}

/** Level 2 (`app` sibling): Sessions under a user that no workbench page opened. */
function DirectSessionsGroup({
  sessions,
  sort,
  actions,
}: {
  sessions: readonly TaskSessionInfo[];
  sort: SortState;
  actions: TaskManagerActions;
}) {
  const words = S.tasks;
  const tokens = sumSessionTokens(sessions);
  const resources = sumSessionResources(sessions);
  const sortedSessions = [...sessions].sort((a, b) => compareSessionsBySort(a, b, sort));
  return (
    <SessionGroup
      icon={ICONS.bubbleLines}
      title={words.directSessions}
      tokens={tokens}
      cpu={resources.cpu}
      memory={resources.memory}
      sessions={sortedSessions}
      actions={actions}
    />
  );
}

/** Collapsible group header `<tr>` followed by its session `<tr>` rows inside the same table. */
function SessionGroup({
  icon,
  title,
  meta,
  tokens,
  cpu,
  memory,
  sessions,
  actions,
}: {
  icon: string;
  title: string;
  meta?: string;
  tokens: TaskTokens;
  cpu: number | null;
  memory: number | null;
  sessions: readonly TaskSessionInfo[];
  actions: TaskManagerActions;
}) {
  const [open, setOpen] = useState(true);
  const words = S.tasks;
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
              <GlyphIcon d={icon} size={ICON_SIZE.inlineGlyph} tone="muted" />
              <strong className={`${styles.tableTitle} ${styles.truncate}`}>{title}</strong>
              {meta !== undefined && (
                <span className={`${styles.muted} ${styles.truncate}`}>{meta}</span>
              )}
            </button>
          </div>
        </TableCell>
        <TableCell align="right" nowrap>
          <span className={styles.subtle}>{words.userSessions(sessions.length)}</span>
        </TableCell>
        <TableCell numeric nowrap>
          <code className={styles.metricMuted}>{formatTokens(tokens.total)}</code>
        </TableCell>
        <TableCell numeric nowrap>
          <code className={styles.metricMuted}>{formatCpu(cpu, words.unmeasured)}</code>
        </TableCell>
        <TableCell numeric nowrap>
          <code className={styles.metricMuted}>
            {formatMemory(memory, formatBytes, words.unmeasured)}
          </code>
        </TableCell>
      </TableRow>
      {open &&
        sessions.map((session) => (
          <SessionRow key={session.sessionId} session={session} actions={actions} />
        ))}
    </>
  );
}

/** Level 3 (`session` row) + optional expanded Level 4 process rows. */
function SessionRow({
  session,
  flat,
  actions,
}: {
  session: TaskSessionInfo;
  flat?: boolean;
  actions: TaskManagerActions;
}) {
  const [open, setOpen] = useState(false);
  const words = S.tasks;
  const hasProcesses = session.processes.length > 0;
  const sessionTitle = session.title ?? words.untitledSession;
  const status =
    session.status === "running"
      ? { text: words.running, tone: "success" as const, icon: "running" as const }
      : session.status === "compacting"
        ? { text: words.compacting, tone: "attention" as const, icon: "waiting" as const }
        : { text: words.idle, tone: "neutral" as const, icon: "done" as const };

  const toggleProcesses = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next) actions.refresh();
      return next;
    });
  };

  return (
    <>
      <ContextMenu
        label={sessionTitle}
        items={(close) => (
          <>
            <MenuItem
              glyph={ICONS.bubbleLines}
              label={words.openSession}
              onSelect={() => {
                close();
                actions.openSession(session.sessionId);
              }}
            />
            <MenuItem
              glyph={ICONS.externalLink}
              label={words.openInNewTab}
              onSelect={() => {
                close();
                actions.openSessionInNewTab(session.sessionId);
              }}
            />
            {hasProcesses && (
              <MenuItem
                glyph={ICONS.terminalPrompt}
                label={open ? words.collapseProcesses : words.expandProcesses}
                onSelect={() => {
                  close();
                  toggleProcesses();
                }}
              />
            )}
            <MenuSeparator />
            <MenuItem
              glyph={ICONS.copy}
              label={words.copySessionId}
              onSelect={() => {
                close();
                actions.copyText(session.sessionId, words.copiedSessionId);
              }}
            />
            <MenuSeparator />
            <MenuItem
              glyph={ICONS.archive}
              label={words.killSession}
              danger
              onSelect={() => {
                close();
                actions.killSession(session.sessionId);
              }}
            />
          </>
        )}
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
                    actions.openSession(session.sessionId);
                  }}
                  className={styles.cellBtn}
                >
                  <StatusIcon state={status.icon} size="sm" />
                  <code className={styles.sessionId}>{shortSessionId(session.sessionId)}</code>
                  <strong className={styles.sessionTitle}>{sessionTitle}</strong>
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
            <TableCell align="right" nowrap>
              <Pill tone={status.tone}>{status.text}</Pill>
            </TableCell>
            <TableCell numeric nowrap>
              <code className={styles.metricPrimary}>{formatTokens(session.tokens.total)}</code>
            </TableCell>
            <TableCell numeric nowrap>
              <code className={styles.metricMuted}>{formatCpu(session.cpu, words.unmeasured)}</code>
            </TableCell>
            <TableCell numeric nowrap>
              <code className={styles.metricMuted}>
                {formatMemory(session.memory, formatBytes, words.unmeasured)}
              </code>
            </TableCell>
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
            actions={actions}
          />
        ))}
    </>
  );
}

/** Level 4 (`process` row) aligned to the same native `<table>` columns. */
function ProcessRow({
  sessionId,
  process,
  actions,
}: {
  sessionId: string;
  process: TaskProcessInfo;
  actions: TaskManagerActions;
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

  return (
    <ContextMenu
      label={display.code}
      items={(close) => (
        <>
          {subagentSessionId !== null && (
            <>
              <MenuItem
                glyph={ICONS.bubbleLines}
                label={words.openSession}
                onSelect={() => {
                  close();
                  actions.openSession(subagentSessionId);
                }}
              />
              <MenuItem
                glyph={ICONS.externalLink}
                label={words.openInNewTab}
                onSelect={() => {
                  close();
                  actions.openSessionInNewTab(subagentSessionId);
                }}
              />
              <MenuSeparator />
            </>
          )}
          {process.status !== "exited" ? (
            <>
              <MenuItem
                glyph={ICONS.stopCircle}
                label={words.signalSigterm}
                onSelect={() => {
                  close();
                  actions.signalProcess(sessionId, process.id, "SIGTERM");
                }}
              />
              <MenuItem
                glyph={ICONS.zap}
                label={words.signalSigint}
                onSelect={() => {
                  close();
                  actions.signalProcess(sessionId, process.id, "SIGINT");
                }}
              />
              <MenuItem
                glyph={ICONS.refresh}
                label={words.signalSighup}
                onSelect={() => {
                  close();
                  actions.signalProcess(sessionId, process.id, "SIGHUP");
                }}
              />
              <MenuItem
                glyph={ICONS.trash}
                label={words.signalSigkill}
                danger
                onSelect={() => {
                  close();
                  actions.signalProcess(sessionId, process.id, "SIGKILL");
                }}
              />
            </>
          ) : (
            <MenuItem
              glyph={ICONS.trash}
              label={words.removeExitedProcess}
              danger
              onSelect={() => {
                close();
                actions.signalProcess(sessionId, process.id, "SIGTERM", true);
              }}
            />
          )}
          <MenuSeparator />
          <MenuItem
            glyph={ICONS.copy}
            label={words.copyProcessCommand}
            onSelect={() => {
              close();
              actions.copyText(display.code, words.copiedProcessCommand);
            }}
          />
          {process.pid !== null && (
            <MenuItem
              glyph={ICONS.hash}
              label={words.copyProcessPid}
              onSelect={() => {
                close();
                actions.copyText(String(process.pid), words.copiedProcessPid);
              }}
            />
          )}
        </>
      )}
    >
      {(target) => {
        const leadContent = (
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
                      actions.openSession(subagentSessionId);
                    }}
                    className={styles.cellBtn}
                  >
                    {leadContent}
                  </button>
                ) : (
                  <div className={styles.cellStatic}>{leadContent}</div>
                )}
              </div>
            </TableCell>
            <TableCell align="right" nowrap>
              <Pill tone={status.tone}>{status.text}</Pill>
            </TableCell>
            <TableCell numeric nowrap>
              <code className={styles.metricSubtle}>{words.unmeasured}</code>
            </TableCell>
            <TableCell numeric nowrap>
              <code className={styles.metricMuted}>{formatCpu(process.cpu, words.unmeasured)}</code>
            </TableCell>
            <TableCell numeric nowrap>
              <code className={styles.metricMuted}>
                {formatMemory(process.memory, formatBytes, words.unmeasured)}
              </code>
            </TableCell>
          </TableRow>
        );
      }}
    </ContextMenu>
  );
}
