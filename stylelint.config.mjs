import { resolve } from "node:path";

const root = import.meta.dirname;
const tokenSources = [
  resolve(root, "packages/ui/src/themes/modern/tokens.css"),
  resolve(root, "packages/ui/src/themes/modern/fonts.css"),
  resolve(root, "packages/ui/src/themes/modern/accents.css"),
  resolve(root, "packages/ui/src/layers.css"),
  resolve(root, "packages/ui/src/wallpaper.css"),
];

/** @type {import("stylelint").Config} */
export default {
  extends: ["@css-modules-kit/stylelint-plugin/recommended"],
  plugins: ["stylelint-value-no-unknown-custom-properties", "stylelint-declaration-strict-value"],
  rules: {
    // 1. Every var(--*) must exist in packages/ui token stylesheets (or be locally defined).
    "csstools/value-no-unknown-custom-properties": [
      true,
      {
        importFrom: tokenSources,
      },
    ],

    // 2. Colors, transition durations, and z-index must come from design tokens.
    "scale-unlimited/declaration-strict-value": [
      ["/color$/", "fill", "stroke", "transition-duration", "z-index"],
      {
        ignoreValues: {
          "/color$/": ["transparent", "currentColor", "currentcolor", "inherit"],
          fill: ["none", "currentColor", "currentcolor", "inherit"],
          stroke: ["none", "currentColor", "currentcolor", "inherit"],
          "z-index": ["auto", "0"],
        },
        expandShorthand: true,
        recurseLonghand: true,
      },
    ],

    // 3. Disallow cascade/isolation escapes in plugin CSS Modules.
    "declaration-no-important": true,
    "selector-pseudo-class-disallowed-list": [
      ["global"],
      {
        message: "Do not use :global(...) in plugin CSS Modules; styles must stay locally scoped.",
      },
    ],
    "at-rule-disallowed-list": [
      ["layer", "import"],
      {
        message: (name) =>
          name.replace(/^@/, "") === "layer"
            ? "Do not write @layer manually in plugin CSS Modules; pluginCssLayer() wraps them in @layer plugin automatically."
            : "Do not use @import in plugin CSS Modules.",
      },
    ],
    // Disallow viewport-based responsive @media queries (allow a11y queries like prefers-reduced-motion).
    "media-feature-name-disallowed-list": [
      ["/^(min-|max-)?(width|height)$/"],
      {
        message:
          "Do not use viewport width/height @media queries in plugin CSS Modules; use @container instead.",
      },
    ],

    // 4. Disallow bare global element/universal/ID selectors (scoped combinators like .list > * + * are allowed).
    "selector-max-id": 0,
    "selector-max-universal": [0, { ignoreAfterCombinators: [">", "+", "~", " "] }],
    "selector-max-type": [0, { ignore: ["compounded", "descendant", "child"] }],

    // 5. Block raw color literals even in shorthands (border, box-shadow, background).
    "color-no-hex": true,
    "color-named": "never",
    "function-disallowed-list": [
      ["rgb", "rgba", "hsl", "hsla", "oklch", "oklab", "lab", "lch", "hwb"],
      {
        message: (fn) =>
          `Do not use raw color function "${fn}()"; use a --ui-* design token instead.`,
      },
    ],
  },
};
