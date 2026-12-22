# ADR-0003 — Text metrics come from compiled font data

Status: **accepted**
Date: 2026-12-21

## Context

Layout needs text measurements: advances, line height, line breaks, caret positions. Early drafts
used Canvas 2D `measureText` in the browser and planned a different source for native builds.

With Slug ([ADR-0002](0002-slug-text-rasterization.md)) the GPU draws glyphs from our own compiled
font data. If layout measured with the browser's font engine, the measured and drawn text would
disagree (shaping, kerning, rounding), and the native build would need yet another source.

## Decision

All text measurement comes from the compiled font data: the same advances, kerning and line
metrics feed layout on the CPU, native builds and the GPU. Canvas 2D `measureText` is not used
by the engine. The Canvas 2D reference renderer draws with the same positions it is given.

## Consequences

- Layout results are identical in Bun tests, in the browser and in scriptc builds, so geometry
  can be tested without a browser.
- The text engine (`measure`, `layout`, `hitTest`, `caretRect`) runs on font data alone and is
  pure TypeScript.
- Text quality depends on our shaping scope ([ADR-0004](0004-text-shaping-scope.md)), not on the
  browser's.
- Fonts must be compiled before use; there is no system font fallback (see ADR-0004).
