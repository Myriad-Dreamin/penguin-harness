/**
 * Task Manager View (`TaskManagerPage`): page shell, `<dl>` summary bar, shared sortable
 * `<Table>` wrapper, and `<tfoot>` idle-pagination footer.
 *
 * Pure presentational Semantic HTML — all I/O and commands come from `useTaskManagerVm()`, while
 * table rows live in `task-rows.tsx` and pure derivations live in `task-model.ts`.
 */
import type { ReactNode } from "react";
import {
  Button,
  Card,
  Chevron,
  ChevronFlip,
  EmptyState,
  GlyphIcon,
  ICONS,
  ICON_SIZE,
  Inline,
  PageFrame,
  PageHeader,
  Segmented,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableFoot,
  TableHead,
  TableHeaderCell,
  TableRow,
  VisuallyHidden,
} from "@prismshadow/penguin-ui";
import { S } from "./strings";
import { formatCost, formatTokens } from "./task-format";
import {
  compareSessions,
  compareSessionsBySort,
  type SortDir,
  type SortKey,
  type SortState,
} from "./task-model";
import { AppGroup, DirectSessionsGroup, SessionRow } from "./task-rows";
import { useTaskManagerVm } from "./use-task-manager-vm";
import styles from "./task-manager-page.module.css";

export { compareSessions, compareSessionsBySort };
export type { SortDir, SortKey, SortState };

interface FooterControls {
  remainingIdleCount: number;
  canCollapseIdle: boolean;
  loadingMore: boolean;
  onExpandIdle: () => void;
  onCollapseIdle: () => void;
  flat?: boolean;
}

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
  const footerBase = {
    loadingMore: vm.loadingMore,
    onExpandIdle: vm.expandIdle,
    onCollapseIdle: vm.collapseIdle,
  };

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
          <TaskTable
            caption={words.sessionCount}
            sort={vm.sort}
            onSort={vm.onSort}
            header={
              <Inline align="center" gap="sm">
                <GlyphIcon d={ICONS.bubbleLines} size={ICON_SIZE.inlineGlyph} tone="muted" />
                <strong className={styles.tableTitle}>{words.sessionCount}</strong>
                <span className={styles.subtle}>
                  (
                  {words.sessionBreakdown(
                    summary.runningCount,
                    summary.shownIdleCount,
                    summary.idleTotal,
                  )}
                  )
                </span>
              </Inline>
            }
            footer={{
              ...footerBase,
              remainingIdleCount: summary.remainingIdleCount,
              canCollapseIdle: summary.canCollapseIdle,
              flat: true,
            }}
          >
            {summary.allShownSessions.map((session) => (
              <SessionRow key={session.sessionId} session={session} flat actions={vm.actions} />
            ))}
          </TaskTable>
        ) : (
          <Stack gap="md">
            {tree.users.map((user, index) => {
              const count =
                user.apps.reduce((n, app) => n + app.sessions.length, 0) + user.sessions.length;
              const isLast = index === tree.users.length - 1;
              return (
                <TaskTable
                  key={user.userId}
                  caption={`${tree.machine} / ${user.userId}`}
                  sort={vm.sort}
                  onSort={vm.onSort}
                  header={
                    <Inline align="center" gap="sm">
                      <GlyphIcon d={ICONS.user} size={ICON_SIZE.inlineGlyph} tone="muted" />
                      <code className={styles.muted}>{tree.machine}</code>
                      <span className={styles.subtle}>&gt;</span>
                      <strong className={styles.monoStrong}>{user.userId}</strong>
                      <span className={styles.subtle}>({words.userSessions(count)})</span>
                    </Inline>
                  }
                  footer={{
                    ...footerBase,
                    remainingIdleCount: isLast ? summary.remainingIdleCount : 0,
                    canCollapseIdle: isLast ? summary.canCollapseIdle : false,
                  }}
                >
                  {user.apps.map((app) => (
                    <AppGroup
                      key={`${app.projectId}/${app.agentId}/${app.pageId}`}
                      app={app}
                      sort={vm.sort}
                      actions={vm.actions}
                    />
                  ))}
                  {user.sessions.length > 0 && (
                    <DirectSessionsGroup
                      sessions={user.sessions}
                      sort={vm.sort}
                      actions={vm.actions}
                    />
                  )}
                </TaskTable>
              );
            })}
          </Stack>
        )}
      </Stack>
    </PageFrame>
  );
}

/** Shared semantic `<table>` frame with sortable `<th aria-sort>` headers and `<tfoot>`. */
function TaskTable({
  caption,
  header,
  sort,
  onSort,
  footer,
  children,
}: {
  caption: string;
  header: ReactNode;
  sort: SortState;
  onSort: (key: SortKey) => void;
  footer: FooterControls;
  children: ReactNode;
}) {
  const words = S.tasks;
  const cols: readonly { key: SortKey; label: string }[] = [
    { key: "status", label: words.colStatus },
    { key: "tokens", label: words.colTokens },
    { key: "cpu", label: words.colCpu },
    { key: "memory", label: words.colMemory },
  ];
  const showFooter = footer.remainingIdleCount > 0 || footer.canCollapseIdle;

  return (
    <Table size="md" caption={caption}>
      <TableHead>
        <TableHeaderCell>{header}</TableHeaderCell>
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
      </TableHead>
      <TableBody>{children}</TableBody>
      {showFooter && (
        <TableFoot>
          <TableRow>
            <TableCell colSpan={5}>
              <div className={styles.footerBar}>
                {footer.remainingIdleCount > 0 ? (
                  <>
                    <button
                      type="button"
                      data-testid="expand-idle-sessions"
                      disabled={footer.loadingMore}
                      onClick={footer.onExpandIdle}
                      className={styles.footerBtn}
                    >
                      <span aria-hidden className={styles.footerIcon}>
                        <Chevron open size={12} />
                      </span>
                      <span>{words.showMoreIdle(footer.remainingIdleCount)}</span>
                    </button>
                    {footer.canCollapseIdle && (
                      <button
                        type="button"
                        data-testid="collapse-idle-sessions"
                        disabled={footer.loadingMore}
                        onClick={footer.onCollapseIdle}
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
                    disabled={footer.loadingMore}
                    onClick={footer.onCollapseIdle}
                    className={styles.footerBtn}
                  >
                    <span aria-hidden className={styles.footerIcon}>
                      <ChevronFlip up size={12} />
                    </span>
                    <span>{words.showLessIdle}</span>
                  </button>
                )}
              </div>
            </TableCell>
          </TableRow>
        </TableFoot>
      )}
    </Table>
  );
}
