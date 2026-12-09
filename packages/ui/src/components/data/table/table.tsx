/**
 * The data table: a header row in the small rung, medium weight and muted ink, ruled off from the
 * body; rows ruled off from each other that lighten under the pointer; two densities.
 *
 * A table on its own is framed — a bordered box on the surface that scrolls sideways when the
 * columns outgrow it, with the header on the muted strip — and carries the `ui-frame` hook like a
 * card, so a theme redraws both boxes alike. A table inside a card is bare (`framed={false}`): the
 * card is the box, and the header keeps its rung and its rule without a strip.
 *
 *   <Table>
 *     <TableHead>
 *       <TableHeaderCell>Name</TableHeaderCell>
 *       <TableHeaderCell align="right">Cost</TableHeaderCell>
 *     </TableHead>
 *     <TableBody>
 *       <TableRow>
 *         <TableCell>alpha</TableCell>
 *         <TableCell numeric>$0.12</TableCell>
 *       </TableRow>
 *     </TableBody>
 *   </Table>
 */
import { createContext, useContext } from "react";
import type {
  HTMLAttributes,
  ReactNode,
  Ref,
  TableHTMLAttributes,
  TdHTMLAttributes,
  ThHTMLAttributes,
} from "react";

export type TableSize = "sm" | "md";
export type TableSortDirection = "asc" | "desc" | "none";

interface TableContextValue {
  size: TableSize;
  framed: boolean;
}

const TableContext = createContext<TableContextValue>({ size: "md", framed: true });

/** A cell's padding per density; the header and the body share it, so columns line up. */
const CELL: Record<TableSize, string> = {
  sm: "px-2 py-1.5",
  md: "px-3 py-2",
};

export interface TableProps extends TableHTMLAttributes<HTMLTableElement> {
  /** `md` on a page (the default), `sm` in a dialog, a card or a dense panel. */
  size?: TableSize;
  /** Its own bordered box (the default); `false` inside a card, which is the box. */
  framed?: boolean;
  /** Read by assistive technology only: what the table lists. */
  caption?: ReactNode;
  /** On the box around the table: its place in the page. */
  className?: string;
  /** On the table: a minimum width for the columns, a fixed layout. */
  tableClassName?: string;
  children?: ReactNode;
}

export function Table({
  size = "md",
  framed = true,
  caption,
  className = "",
  tableClassName = "",
  children,
  ...rest
}: TableProps) {
  return (
    <TableContext.Provider value={{ size, framed }}>
      <div
        className={`${
          framed
            ? "ui-frame overflow-x-auto overflow-y-clip rounded-md border border-line bg-surface"
            : "overflow-x-auto"
        } ${className}`}
        data-wallpaper-surface={framed ? "panel" : undefined}
      >
        <table
          {...rest}
          className={`w-full text-left ${size === "sm" ? "text-xs" : "text-sm"} ${tableClassName}`}
        >
          {caption !== undefined && <caption className="sr-only">{caption}</caption>}
          {children}
        </table>
      </div>
    </TableContext.Provider>
  );
}

/** The header: one row of `TableHeaderCell`s. */
export function TableHead({ children }: { children?: ReactNode }) {
  const { framed } = useContext(TableContext);
  return (
    <thead>
      <tr
        className={`border-b border-line text-xs text-fg-muted ${framed ? "bg-surface-muted" : ""}`}
      >
        {children}
      </tr>
    </thead>
  );
}

export type TableAlign = "left" | "center" | "right";

const ALIGN: Record<TableAlign, string> = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
};

const ARIA_SORT: Record<TableSortDirection, "ascending" | "descending" | "none"> = {
  asc: "ascending",
  desc: "descending",
  none: "none",
};

export interface TableHeaderCellProps extends ThHTMLAttributes<HTMLTableCellElement> {
  align?: TableAlign;
  /** Current sort direction of this column; sets WAI-ARIA `aria-sort` on `<th>`. */
  sort?: TableSortDirection;
  /** Makes the column header a native sort `<button>` inside `<th>`. */
  onSort?: () => void;
  /** Test id placed on the inner sort button when `onSort` is provided. */
  sortTestId?: string;
  children?: ReactNode;
}

/** A column's name. Headers never wrap; an empty one heads an actions column. */
export function TableHeaderCell({
  align = "left",
  sort,
  onSort,
  sortTestId,
  className = "",
  children,
  ...rest
}: TableHeaderCellProps) {
  const { size } = useContext(TableContext);
  const active = sort === "asc" || sort === "desc";
  return (
    <th
      scope="col"
      aria-sort={sort !== undefined ? ARIA_SORT[sort] : rest["aria-sort"]}
      {...rest}
      className={`${CELL[size]} whitespace-nowrap font-medium ${ALIGN[align]} ${className}`}
    >
      {onSort !== undefined ? (
        <button
          type="button"
          data-testid={sortTestId}
          data-active={active ? "true" : undefined}
          onClick={onSort}
          className={`inline-flex cursor-pointer select-none items-center gap-1 transition-colors duration-150 hover:text-fg ${
            align === "right" ? "justify-end" : align === "center" ? "justify-center" : ""
          } ${active ? "font-semibold text-fg" : "text-fg-muted"}`}
        >
          <span>{children}</span>
          {active && (
            <span aria-hidden className="font-mono leading-none">
              {sort === "desc" ? "↓" : "↑"}
            </span>
          )}
        </button>
      ) : (
        children
      )}
    </th>
  );
}

export function TableBody({
  children,
  ...rest
}: HTMLAttributes<HTMLTableSectionElement> & { children?: ReactNode }) {
  return <tbody {...rest}>{children}</tbody>;
}

/** Optional footer group (`<tfoot>`) for summary totals or load-more controls. */
export function TableFoot({
  className = "",
  children,
  ...rest
}: HTMLAttributes<HTMLTableSectionElement> & { children?: ReactNode }) {
  return (
    <tfoot {...rest} className={`border-t border-line-muted ${className}`}>
      {children}
    </tfoot>
  );
}

export interface TableRowProps extends HTMLAttributes<HTMLTableRowElement> {
  ref?: Ref<HTMLTableRowElement>;
  /** Subtle muted surface for nested or secondary rows. */
  muted?: boolean;
  children?: ReactNode;
}

/** A body row: ruled off from the next, lighter under the pointer. */
export function TableRow({ ref, muted = false, className = "", children, ...rest }: TableRowProps) {
  return (
    <tr
      ref={ref}
      {...rest}
      className={`border-b border-line-muted transition-colors duration-150 last:border-b-0 hover:bg-control-hover ${
        muted ? "bg-surface-muted " : ""
      }${rest.onClick !== undefined ? "cursor-default " : ""}${className}`}
    >
      {children}
    </tr>
  );
}

export interface TableCellProps extends TdHTMLAttributes<HTMLTableCellElement> {
  align?: TableAlign;
  /** A figure: tabular, and right-aligned unless `align` says otherwise. */
  numeric?: boolean;
  /** Keep the cell on one line. */
  nowrap?: boolean;
  children?: ReactNode;
}

export function TableCell({
  align,
  numeric = false,
  nowrap = false,
  className = "",
  children,
  ...rest
}: TableCellProps) {
  const { size } = useContext(TableContext);
  const side = align ?? (numeric ? "right" : "left");
  return (
    <td
      {...rest}
      className={`${CELL[size]} ${ALIGN[side]} ${numeric ? "tabular-nums" : ""} ${
        nowrap ? "whitespace-nowrap" : ""
      } ${className}`}
    >
      {children}
    </td>
  );
}
