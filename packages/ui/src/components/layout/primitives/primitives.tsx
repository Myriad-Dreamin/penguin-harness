/**
 * Core layout primitives (`Stack` and `Inline`) backed by `primitives.css` (served into
 * `@layer components` by `theme.css`) and the active theme's `--ui-space-unit` density scale.
 *
 * Neither component emits Tailwind utility classes, so plugins and external consumers can compose
 * layouts without depending on the host's Tailwind build scan.
 */
import type { HTMLAttributes, ReactNode } from "react";

export type SpaceStep = "none" | "xs" | "sm" | "md" | "lg";
export type LayoutAlign = "start" | "center" | "end" | "baseline" | "stretch";
export type LayoutJustify = "start" | "center" | "end" | "between";

export interface StackProps extends HTMLAttributes<HTMLElement> {
  as?: "div" | "section" | "ul" | "ol";
  gap?: SpaceStep;
  align?: LayoutAlign;
  justify?: LayoutJustify;
  /** Draws a 1px `--ui-line-muted` divider between adjacent children. */
  divided?: boolean;
  children?: ReactNode;
}

/** Vertical flex stack with token-scaled spacing and optional hairline row dividers. */
export function Stack({
  as: Tag = "div",
  gap = "none",
  align,
  justify,
  divided = false,
  className = "",
  children,
  ...rest
}: StackProps) {
  return (
    <Tag
      {...rest}
      data-gap={gap !== "none" ? gap : undefined}
      data-align={align}
      data-justify={justify}
      data-divided={divided ? "true" : undefined}
      className={className ? `layout-stack ${className}` : "layout-stack"}
    >
      {children}
    </Tag>
  );
}

export interface InlineProps extends HTMLAttributes<HTMLElement> {
  as?: "div" | "span" | "header" | "footer" | "nav";
  gap?: SpaceStep;
  gapX?: SpaceStep;
  gapY?: SpaceStep;
  align?: LayoutAlign;
  justify?: LayoutJustify;
  wrap?: boolean;
  grow?: boolean;
  tabular?: boolean;
  children?: ReactNode;
}

/** Horizontal flex row with token-scaled spacing, alignment and optional wrapping. */
export function Inline({
  as: Tag = "div",
  gap = "none",
  gapX,
  gapY,
  align,
  justify,
  wrap = false,
  grow = false,
  tabular = false,
  className = "",
  children,
  ...rest
}: InlineProps) {
  return (
    <Tag
      {...rest}
      data-gap={gap !== "none" ? gap : undefined}
      data-gap-x={gapX && gapX !== "none" ? gapX : undefined}
      data-gap-y={gapY && gapY !== "none" ? gapY : undefined}
      data-align={align}
      data-justify={justify}
      data-wrap={wrap ? "true" : undefined}
      data-grow={grow ? "true" : undefined}
      data-tabular={tabular ? "true" : undefined}
      className={className ? `layout-inline ${className}` : "layout-inline"}
    >
      {children}
    </Tag>
  );
}

/** Renders content only for assistive technologies while keeping it visually hidden. */
export function VisuallyHidden({ children }: { children: ReactNode }) {
  return <span className="layout-sr-only">{children}</span>;
}
