# ADR-0006 — One WebGPU renderer and independent HTML/CSS comparisons

Status: **proposed**
Date: 2026-12-22

## Context

Browser and native builds can share the same WebGPU renderer. A UI frame is mostly rounded
rectangles with borders, text runs, a few images and optional shader slots.

Vector Lab uses Canvas 2D to isolate glyph rasterization by feeding both renderers the
same positions ([ADR-0003](0003-text-metrics-from-font-data.md)). Replaying the GUI display
list on Canvas would also reproduce any mistakes in layout, line breaks and paint order.
Real HTML and CSS give us an independent implementation of those decisions.

A stack of push/pop clip commands maps to scissor changes on WebGPU, and each scissor change
breaks a batch. Layering matters: a popup must cover what is under it.

## Decision

- WebGPU is the only GUI renderer. Browser builds use WebGPU and native builds use Dawn.
  Keep Canvas 2D comparisons local to Vector Lab. No GUI backend interface is needed.
- Paint produces a flat display list in paint order. Commands include rect (fill, border width and
  color, four radii), text run (glyph instances with font, size, color), image, shader slot.
- Every command carries its resolved clip rect (and clip radius) instead of push/pop commands.
- The main UI pass uses an instanced SDF pipeline for rects and the Slug pipeline for text.
  Batch adjacent commands with compatible pipelines and bindings. Preserve paint order.
  Shaders discard outside the clip rect.
- A shader slot can draw inline with its own viewport and scissor, or render to a texture
  before the UI pass. Composite that texture at the slot's position in paint order.
- Overlays (popups, tooltips, menus) are painted after the main tree in a separate layer of the
  same list.

## Verification

Write a small HTML/CSS page for each representative screen. Share the content, font files,
design values and viewport with the GUI example. Let the browser compute the layout and
shape whole text runs independently. Never generate the HTML from the display list,
`LayoutBox[]` or positioned glyphs. For the tuning panel, reuse its existing DOM view
([ADR-0013](0013-first-target-tuning-panel.md)).

Wait for fonts to load and capture both views with `tools/frames.ts` at DPR 1 and 2.
Compare element bounds in CSS pixels and check line breaks, clipping, stacking and readability.
Use explicit line heights and matching kerning and ligature settings. Inspect pixel differences
to diagnose issues. Browser hinting and antialiasing can differ from Slug even when layout agrees.
Keep exact geometry and command order assertions in Bun tests.

## Consequences

- Draw count depends on pipeline and binding changes in paint order.
- Paint and hit testing share `LayoutBox[]` and clipping rules.
- HTML fixtures live in browser tests. Native builds have no DOM dependency.
- Instance records come from a sandblaster scope ([ADR-0005](0005-font-data-as-artifact.md)).
- Shadows and blur are out of scope until a consumer needs them.
