/**
 * Minimal layout & accessibility primitives (`Stack`, `Inline`, `VisuallyHidden`) backed by
 * `primitives.css` (served into `@layer components` by `theme.css`) and `--ui-space-unit`.
 *
 * Kept intentionally small: direction, token-stepped gap, alignment, and wrapping. Component-
 * specific layout rules (truncation, flex-shrink, custom column gaps) belong in CSS.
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
  children?: ReactNode;
}

/** Vertical flex stack with token-scaled spacing. */
export function Stack({
  as: Tag = "div",
  gap = "none",
  align,
  justify,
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
      className={className ? `layout-stack ${className}` : "layout-stack"}
    >
      {children}
    </Tag>
  );
}

export interface InlineProps extends HTMLAttributes<HTMLElement> {
  as?: "div" | "span" | "header" | "footer" | "nav";
  gap?: SpaceStep;
  align?: LayoutAlign;
  justify?: LayoutJustify;
  wrap?: boolean;
  children?: ReactNode;
}

/** Horizontal flex row with token-scaled spacing, alignment and optional wrapping. */
export function Inline({
  as: Tag = "div",
  gap = "none",
  align,
  justify,
  wrap = false,
  className = "",
  children,
  ...rest
}: InlineProps) {
  return (
    <Tag
      {...rest}
      data-gap={gap !== "none" ? gap : undefined}
      data-align={align}
      data-justify={justify}
      data-wrap={wrap ? "true" : undefined}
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
