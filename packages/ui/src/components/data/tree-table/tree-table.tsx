/**
 * Responsive hierarchical metric table (`TreeTable`) for monitoring, resource, and status lists:
 * a framed card with a container-query context, a ruled muted header strip with sortable metric
 * columns, expandable/indented rows with aligned right-hand tabular metrics, folded sub-lists, and
 * an optional trailing show-more/collapse footer row.
 *
 * Backed by `tree-table.css` (served into `@layer components` by `theme.css`) using only design
 * tokens — zero Tailwind utility classes, so plugins and external consumers compose full tree
 * tables with virtually zero custom CSS.
 */
import type { HTMLAttributes, ReactNode, Ref } from "react";
import { Text } from "../../content/typography/typography";
import { Chevron, ChevronFlip } from "../../icons/chevron/chevron";
import { Card } from "../../layout/card/card";
import { Fold } from "../../layout/fold/fold";

export type TreeTableColumnSize = "sm" | "md" | "lg";
export type TreeTableIndent = 0 | 1 | 2;
export type TreeTableSortDir = "asc" | "desc";

export interface TreeTableProps {
  children: ReactNode;
  className?: string;
}

/** Framed section card providing the `@container` context for `TreeTable` rows and columns. */
export function TreeTable({ children, className = "" }: TreeTableProps) {
  return (
    <Card
      as="section"
      padding="none"
      className={className ? `tree-table ${className}` : "tree-table"}
    >
      {children}
    </Card>
  );
}

export interface TreeTableHeadProps {
  leading: ReactNode;
  trailing?: ReactNode;
}

/** Ruled muted header strip at the top of a `TreeTable`. */
export function TreeTableHead({ leading, trailing }: TreeTableHeadProps) {
  return (
    <div data-slot="head" className="tree-table-row tree-table-head">
      <div className="tree-table-lead" data-wrap="header">
        {leading}
      </div>
      {trailing}
    </div>
  );
}

/** Right-aligned container for tabular metric cells or sort buttons. */
export function TreeTableMetrics({ children }: { children: ReactNode }) {
  return <span className="tree-table-metrics">{children}</span>;
}

export interface TreeTableMetricCellProps {
  size: TreeTableColumnSize;
  /** `"right"` right-aligns text; `"end"` flex-aligns badges/pills to the trailing edge. */
  align?: "right" | "end";
  children: ReactNode;
}

/** Fixed-track metric cell aligned with its corresponding `TreeTableSortButton`. */
export function TreeTableMetricCell({ size, align = "right", children }: TreeTableMetricCellProps) {
  return (
    <span className="tree-table-col tree-table-cell" data-size={size} data-align={align}>
      {children}
    </span>
  );
}

export interface TreeTableSortButtonProps {
  size: TreeTableColumnSize;
  label: string;
  active: boolean;
  dir: TreeTableSortDir;
  onClick: () => void;
  testId?: string;
}

/** Accessible sortable column header aligned with a `TreeTableMetricCell` of the same `size`. */
export function TreeTableSortButton({
  size,
  label,
  active,
  dir,
  onClick,
  testId,
}: TreeTableSortButtonProps) {
  return (
    <button
      type="button"
      data-testid={testId}
      data-size={size}
      data-active={active ? "true" : undefined}
      aria-pressed={active}
      onClick={onClick}
      className="tree-table-col tree-table-sort"
    >
      <Text as="span" variant="small" truncate>
        {label}
      </Text>
      {active && (
        <Text
          as="span"
          variant="small"
          mono
          shrink={false}
          aria-hidden
          className="tree-table-sort-arrow"
        >
          {dir === "desc" ? "↓" : "↑"}
        </Text>
      )}
    </button>
  );
}

export interface TreeTableToggleConfig {
  open: boolean;
  onToggle: () => void;
  label: string;
  testId?: string;
}

export interface TreeTableRowProps extends Omit<HTMLAttributes<HTMLElement>, "onClick"> {
  ref?: Ref<HTMLElement>;
  indent?: TreeTableIndent;
  wrapLead?: "none" | "wrap";
  surface?: "default" | "muted";
  contextMenuCursor?: boolean;
  /**
   * Optional leading disclosure chevron button, or `"placeholder"` to reserve the same slot width
   * so leaf rows stay aligned with expandable siblings.
   */
  toggle?: TreeTableToggleConfig | "placeholder";
  onClick?: () => void;
  /** Applied to the inner main button when `toggle` splits the row into two buttons. */
  bodyTestId?: string;
  bodyAttrs?: Record<string, string | undefined>;
  leading: ReactNode;
  trailing?: ReactNode;
}

/**
 * Semantic row inside a `TreeTable`:
 * - With `toggle`: renders a split row (independent chevron toggle button + main body button).
 * - With `onClick` (no `toggle`): renders a native `<button type="button">` row.
 * - Without `onClick` or `toggle`: renders a static `<div>` row.
 */
export function TreeTableRow({
  ref,
  indent = 0,
  wrapLead = "none",
  surface = "default",
  contextMenuCursor = false,
  toggle,
  onClick,
  bodyTestId,
  bodyAttrs,
  leading,
  trailing,
  className = "",
  ...rest
}: TreeTableRowProps) {
  if (toggle !== undefined) {
    return (
      <div
        ref={ref as Ref<HTMLDivElement>}
        {...(rest as HTMLAttributes<HTMLDivElement>)}
        data-indent={indent === 2 ? "2" : undefined}
        className={className ? `tree-table-split ${className}` : "tree-table-split"}
      >
        {toggle === "placeholder" ? (
          <span aria-hidden className="tree-table-toggle-slot">
            <Chevron open={false} size={12} className="tree-table-toggle-placeholder" />
          </span>
        ) : (
          <button
            type="button"
            data-testid={toggle.testId}
            aria-expanded={toggle.open}
            aria-label={toggle.label}
            data-tooltip={toggle.label}
            onClick={toggle.onToggle}
            className="tree-table-toggle-btn"
          >
            <Chevron open={toggle.open} size={12} />
          </button>
        )}
        <button
          type="button"
          data-testid={bodyTestId}
          {...bodyAttrs}
          onClick={onClick}
          className="tree-table-split-body"
        >
          <span className="tree-table-lead" data-wrap={wrapLead !== "none" ? wrapLead : undefined}>
            {leading}
          </span>
          {trailing}
        </button>
      </div>
    );
  }

  const content = (
    <>
      <span
        className="tree-table-lead"
        data-indent={indent !== 0 ? String(indent) : undefined}
        data-wrap={wrapLead !== "none" ? wrapLead : undefined}
      >
        {leading}
      </span>
      {trailing}
    </>
  );

  if (onClick !== undefined) {
    return (
      <button
        type="button"
        ref={ref as Ref<HTMLButtonElement>}
        {...(rest as HTMLAttributes<HTMLButtonElement>)}
        onClick={onClick}
        data-surface={surface !== "default" ? surface : undefined}
        data-context-cursor={contextMenuCursor ? "true" : undefined}
        data-clickable="true"
        className={
          className
            ? `tree-table-row tree-table-row-btn ${className}`
            : "tree-table-row tree-table-row-btn"
        }
      >
        {content}
      </button>
    );
  }

  return (
    <div
      ref={ref as Ref<HTMLDivElement>}
      {...(rest as HTMLAttributes<HTMLDivElement>)}
      data-surface={surface !== "default" ? surface : undefined}
      data-context-cursor={contextMenuCursor ? "true" : undefined}
      className={className ? `tree-table-row ${className}` : "tree-table-row"}
    >
      {content}
    </div>
  );
}

export interface TreeTableFoldProps {
  open: boolean;
  surface?: "default" | "muted";
  children: ReactNode;
}

/** Animated fold wrapper for nested `TreeTable` rows with hairline dividers. */
export function TreeTableFold({ open, surface = "default", children }: TreeTableFoldProps) {
  return (
    <Fold
      open={open}
      bodyClassName={surface === "muted" ? "tree-table-fold-muted" : "tree-table-fold"}
    >
      {children}
    </Fold>
  );
}

export interface TreeTableFooterAction {
  label: string;
  onClick: () => void;
  icon?: "down" | "up";
  disabled?: boolean;
  testId?: string;
}

export interface TreeTableFooterRowProps {
  indent?: 0 | 2;
  primary: TreeTableFooterAction;
  secondary?: Omit<TreeTableFooterAction, "icon">;
}

/** Trailing action row inside a `TreeTable` (e.g. "Show N more" + optional "Show less"). */
export function TreeTableFooterRow({ indent = 0, primary, secondary }: TreeTableFooterRowProps) {
  const iconNode =
    primary.icon !== undefined ? (
      <span aria-hidden className="tree-table-footer-icon">
        {primary.icon === "down" ? <Chevron open size={12} /> : <ChevronFlip up size={12} />}
      </span>
    ) : null;

  if (secondary === undefined) {
    return (
      <button
        type="button"
        data-testid={primary.testId}
        data-indent={indent === 2 ? "2" : undefined}
        data-standalone="true"
        disabled={primary.disabled}
        onClick={primary.onClick}
        className="tree-table-footer-primary"
      >
        {iconNode}
        <Text as="span" variant="small" truncate>
          {primary.label}
        </Text>
      </button>
    );
  }

  return (
    <div className="tree-table-footer">
      <button
        type="button"
        data-testid={primary.testId}
        data-indent={indent === 2 ? "2" : undefined}
        disabled={primary.disabled}
        onClick={primary.onClick}
        className="tree-table-footer-primary"
      >
        {iconNode}
        <Text as="span" variant="small" truncate>
          {primary.label}
        </Text>
      </button>
      <button
        type="button"
        data-testid={secondary.testId}
        disabled={secondary.disabled}
        onClick={secondary.onClick}
        className="tree-table-footer-secondary"
      >
        {secondary.label}
      </button>
    </div>
  );
}
