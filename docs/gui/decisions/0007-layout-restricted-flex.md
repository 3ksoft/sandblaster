# ADR-0007 — Own restricted flex layout

Status: **proposed**
Date: 2026-12-21

## Context

Options were our own layout, Yoga (C++, WebAssembly in the browser) or Taffy (Rust, FFI).
Yoga and Taffy are CSS-compatible but add a foreign dependency in the browser and in native builds,
and their behavior is far larger than what game UI and tools use.

## Decision

Write our own layout with a stated, restricted model. Two passes: measure (children to parent,
under constraints) and arrange (parent to children). Supported from the start:

- flex row and column, gap, padding, grow, shrink, align and justify (start, center, end,
  stretch, between);
- fixed, full and content sizes; min and max width and height;
- absolute positioning relative to a parent, for popups, tooltips and menus;
- text measured by the text engine with a maximum width, re-measured after the width is known;
- scroll containers with clipping.

Not supported: wrap, grid, margins, floats, percentages other than full, baseline alignment
until a consumer needs it.

Layout sits behind `computeLayout(tree, viewport, text) → LayoutBox[]`, so it could be replaced by
Taffy later without touching paint or input.

## Consequences

- Geometry tests in `bun test` define the model; each supported property gets cases.
- Anything outside the model is a clear error at style compile time ([ADR-0008](0008-tailwind-subset-compiled.md)),
  not silent CSS-like behavior.
- Expect several hundred lines with tests, not the 150–250 early drafts estimated.
