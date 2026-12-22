# ADR-0008 — Tailwind subset compiled at build time

Status: **proposed**
Date: 2026-12-21

## Context

Elements are styled with class strings. Tailwind's vocabulary is familiar to people and to coding
models, which write it fluently. Parsing class strings at run time would put a parser, color names
and the whole scale into every native executable, and typos would surface only on screen.

## Decision

- Styles are written as Tailwind classes from a documented subset (layout, spacing, sizes,
  colors, borders, radii, text, opacity, overflow, and the variants `hover:`, `active:`, `focus:`,
  `disabled:`).
- Scales and the full color palette are copied from Tailwind as they are. Semantic tokens
  (`bg-surface`, `text-primary`, `border-muted`…) map to palette entries through a theme.
- A build step compiles every class string to an entry in a style table. Elements carry a style
  index. Unknown classes fail the build.
- Colors are packed as `u32` RGBA.
- Arbitrary values (`w-[137px]`), breakpoints and dark-mode variants are out of scope; theme
  switching replaces the token table.

## Consequences

- Native builds contain style tables, not a parser.
- Class strings can also be checked by the TypeScript compiler with template literal types; worth
  doing if the build step alone gives errors too late in the editor.
- A dev mode may parse at run time for fast iteration, with the same parser and the same errors.
