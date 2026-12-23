# GUI and text: plan

Read this first. It says what we are building, what is done, what comes next, and which decisions
are already made. Each decision lives in [decisions/](decisions/) as a numbered ADR. Do not reopen
an accepted ADR in passing. To change one, write a new ADR that supersedes it.

## Goal

A GUI engine for the WebGPU ecosystem that does not need a browser DOM. Applications describe
semantic elements styled with a subset of Tailwind classes. The engine resolves style, lays out
on the CPU, and paints a display list on WebGPU. The same code runs in the browser and in a native
executable built with scriptc and Dawn.

The first real consumer is the tuning panel that ten games copy today ([ADR-0013](decisions/0013-first-target-tuning-panel.md)).
The engine is also where `@salina/kit` ends up ([ADR-0001](decisions/0001-gui-and-kit-live-in-sandblaster.md)).

## Pipeline

```text
elements + classes ──► style (AOT tables) ──► layout (CPU flex) ──► LayoutBox[] in paint order
                                                                      │        │         │
                                                                    paint   hit test   a11y tree
                                                                      │     focus/input
                                                              display list
                                                                      │
                                                    WebGPU (SDF rects + Slug text in one UI pass)
```

Text runs through its own engine built on compiled font data. Layout, hit testing and the GPU read
the same glyph metrics ([ADR-0003](decisions/0003-text-metrics-from-font-data.md)).

## Decisions

| ADR | Decision | Status |
|---|---|---|
| [0001](decisions/0001-gui-and-kit-live-in-sandblaster.md) | GUI and kit live in sandblaster; consumers do not need salina | accepted |
| [0002](decisions/0002-slug-text-rasterization.md) | Glyphs are rasterized with Slug | accepted |
| [0003](decisions/0003-text-metrics-from-font-data.md) | Text metrics come from compiled font data | accepted |
| [0004](decisions/0004-text-shaping-scope.md) | Minimal Latin shaper with compiled cmap and pair kerning | accepted |
| [0005](decisions/0005-font-data-as-artifact.md) | Font data is a sandblaster scope and a baked artifact | proposed |
| [0006](decisions/0006-display-list-and-renderer.md) | WebGPU renderer, independent HTML/CSS comparisons | proposed |
| [0007](decisions/0007-layout-restricted-flex.md) | Own restricted flex layout | proposed |
| [0008](decisions/0008-tailwind-subset-compiled.md) | Tailwind subset compiled at build time | proposed |
| [0009](decisions/0009-user-api-and-reactivity.md) | `view(state)` in TSX, rebuilt in full on change | accepted |
| [0010](decisions/0010-platform-host-and-native-window.md) | The host drives the engine; hidden input for text in browsers, SDL3 natively | accepted |
| [0011](decisions/0011-focus-and-input-for-game-overlays.md) | Focus and input for UI layered over a game | accepted |
| [0012](decisions/0012-accessibility.md) | Accessibility through a semantic tree, AccessKit later | deferred |
| [0013](decisions/0013-first-target-tuning-panel.md) | The tuning panel is the first real target | accepted |

Statuses: **accepted** (build on it), **proposed** (default unless the stage that needs it shows
otherwise; accept it there), **open** (decide before the stage that needs it), **deferred**
(not before the stage named in it), **superseded** (replaced by a newer ADR).

## Stages

Each stage ends with a check that passes or fails: a test, or frames from `tools/frames.ts`
compared side by side. Mark a stage done here in the same change that completes it.

### Stage 1: text engine (in `packages/vector`)

Status: **in progress**. The Vector Lab prototype is complete. Steps 1–4 are implemented
in `packages/vector`. The prototype
uses the original Slug coverage by default and has a timestamp benchmark excluding
the clear. Two families with four styles each compile to separate data sets.
The shared scope and combined artifact are still pending. See `packages/vector/README.md`.

1. Key glyphs by glyph index, not by character. Map characters through cmap.
2. Kerning from `kern`/GPOS pair adjustments, within the scope that [ADR-0004](decisions/0004-text-shaping-scope.md) settles.
3. `TextEngine`: `measure`, `layout(maxWidth)` with line breaking, `hitTest`, `caretRect`. Tests in `bun test`, no GPU.
4. Line metrics from the font (ascender, descender, line gap, cap height) replace the hard-coded baseline `-0.32`.
5. Small-text benchmark: a page of about 3000 glyphs at 12 px, GPU time measured without the clear.
   Vector Lab retains Canvas 2D for isolated glyph comparisons. Keep Slug's original coverage
   by default, with no automatic snapping or bitmap cache.
6. Font data described by a scope and baked as an artifact ([ADR-0005](decisions/0005-font-data-as-artifact.md)).
7. Several fonts and weights in one data set (regular, bold, mono at least).

Done when: a paragraph wraps at a given width with the same line breaks in `bun test` and on screen,
the caret lands on the clicked character, and 12 px text is readable at normal scale.

### Stage 2: display list and rect renderer

Status: **in progress**. `packages/gui/src/schema` defines the data contracts as one
scope per domain, with a separate one for the WebGPU records. The SDL3 demo
draws SDF rectangles and Slug text in one pass with flex geometry.
`packages/gui/src/paint` turns layout into the display list. `packages/gui/src/render`
draws it in the browser and in Dawn with the same shaders, linked from the scope,
and with clip, size and font per glyph. The panel is identical in both, pixel for pixel.
The panel has an HTML reference that also checks text positions. The scrolled list
with an overlapping popup was compared with its HTML page by eye and by a pixel
difference at DPR 2 only. Popups come after the main tree, above everything. Pending: the
comparison of the list in `bun run compare` at both DPRs, and image and shader commands
beyond the `surface` callback.

1. Display list types: rect (fill, border, radii), text run, image, shader slot. Each carries a clip rect.
2. Use the SDF and Slug pipelines in paint order within one WebGPU render pass
   ([ADR-0006](decisions/0006-display-list-and-renderer.md)).
3. Build a matching static page in HTML/CSS. The browser computes its own geometry from
   the same design values. The GUI side can use explicit boxes until stage 3.

Done when: nested rounded panels, borders, clipped text and an overlapping popup agree
with the HTML/CSS example in geometry and paint order at DPR 1 and 2. Glyph antialiasing
may differ.

### Stage 3: style and layout

Status: **implemented for the SDL3 panel**. The compiler and restricted flex
layout are in `packages/gui/src/compiler` and `packages/gui/src/layout`.
Layout computes scroll ranges and resolved clips. Run `bun run --cwd packages/gui compare`
for independent CSS bounds and line break checks at two widths and DPRs.

1. Tailwind subset parser and theme with semantic tokens; build-time compilation to style tables ([ADR-0008](decisions/0008-tailwind-subset-compiled.md)).
   Unknown classes fail the build.
2. Restricted flex layout: measure and arrange, gap, padding, grow, shrink, min/max, absolute ([ADR-0007](decisions/0007-layout-restricted-flex.md)).
3. Scroll containers and clipping.

Done when: geometry tests cover each supported property, and the stage 2 GUI screen uses
classes. Compare its element bounds and line breaks with the same HTML/CSS page at narrow
and wide viewport widths.

### Stage 4: interaction

Status: **done**. `Ui` in `packages/gui/src/view` runs the view,
keeps hover, press, focus, scroll, the edited text, the open popup and the tooltip by element ID,
and hit tests the layout boxes. Each `Ui` has an input policy and accepts pointer, wheel, key and
navigation events, and the time for tooltips. Class strings are collected from the TSX source at
build time. Both demos and the CSS comparison use the same panel in TSX, and scriptc compiles it.
The engine provides the text field, popups and tooltips. The other widgets are components in
`packages/gui/examples/controls.tsx`, and the scene `?scene=tuning` uses all of them. They get a
permanent place with their first consumer (stage 5). `attach` in `packages/gui/src/host/browser.ts`
connects a canvas, and `bun run host` checks it with real input in Chromium. Firefox and Safari are
not tested. Gamepads stay with kit's input layer, so they are checked with its screens (stage 6).

1. Elements in TSX from `view(state)`, with engine state kept by element identity ([ADR-0009](decisions/0009-user-api-and-reactivity.md)).
2. Hit testing from the same `LayoutBox[]` as paint. Hover, active, focus, disabled states.
3. Focus policy for overlays and gamepad navigation ([ADR-0011](decisions/0011-focus-and-input-for-game-overlays.md)).
4. Widgets the tuning panel needs: button, checkbox, select (popup above everything), slider with
   pointer capture, number field (text editing with caret and selection), search field, collapsible
   section, tooltip.
5. Platform host interface for the browser ([ADR-0010](decisions/0010-platform-host-and-native-window.md)).

Done when: every widget works by mouse and keyboard in a demo page, checked with frames sequences.

### Stage 5: tuning panel

Status: **in progress**. Steps 1 to 3 are done. Eight of the ten copies are one program with other tables, and
[ADR-0013](decisions/0013-first-target-tuning-panel.md) lists the differences, the faults and the model. The model
and the DOM view are in [`packages/kit`](../../packages/kit/README.md). bosho-rush and mniam use them: they show the
same rows as before (96 and 804), and their `tuningPanel.ts` now holds only the tables, the ways to apply and the
buttons.

1. Compare the ten copies and separate shared logic from per-game tables and hooks.
2. Extract the model into `packages/kit`: leaves, store with base values, diff and copy, apply
   scheduling, doc comments, typed paths for apply/range/options metadata. Move the DOM view of mniam there.
3. Migrate mniam and one other game to the extracted model.
4. Render the same panel with the GUI engine on its own canvas over the game. Build only the visible
   rows. Keep the DOM view until the GUI view is equal in frames and in use. A change now takes 0.6 ms
   with 40 rows open, 3 ms with 200 and 11 ms with 800, four to six times less than when ADR-0013 was
   written, so the first version can show all rows.
5. Migrate the remaining games. What only one of them needs comes with it: comments under the rows
   (powidok), limits and renamed paths (bosho-trash), other code values for each map (cloud-compute).

Done when: no game keeps its own copy of the panel or the store, only its tables and hooks.

### Stage 6: kit moves in

Move `@salina/kit` (input, glyphs, controls view, screens, talk) into sandblaster and port its DOM
screens to the GUI engine. Games import it from sandblaster. Salina's CHANGELOG gets a migration note.

Done when: mniam and theminer run on the moved kit with no DOM screens left, and their screens work
by gamepad, keyboard and mouse.

### Stage 7: native

Status: **experiment**. The [SDL3 demo](../../packages/gui/README.md#sdl3-demo)
uses Bun FFI to exercise Dawn presentation on Wayland and X11, with input, text, clipboard and
cursor. The scriptc bindings remain open.

1. Render pipelines, render passes and surface presentation in `packages/native`.
2. Native platform host: window, events, clipboard, IME, cursor ([ADR-0010](decisions/0010-platform-host-and-native-window.md)).
3. Done early: style, layout, text and paint compile with scriptc and give the same display lists
   as Bun. `bun run native` in `packages/gui` repeats the comparison.

Done when: a native Linux executable shows and operates the tuning panel demo.

### Stage 8: accessibility

AccessKit fed from the semantic tree ([ADR-0012](decisions/0012-accessibility.md)).

## Where things are

| Path | What |
|---|---|
| `packages/vector/` | Slug port, font compiler, comparison demo (stage 1) |
| `packages/gui/` | the engine, from stage 2 on |
| `packages/kit/` | shared parts of games: the tuning panel (stage 5), then the rest of kit (stage 6) |
| `packages/native/` | scriptc + Dawn bindings (stage 7) |
| `~/Projects/salina/packages/kit/` | kit today (stage 6) |
| `~/Projects/games/*/src/tuningPanel.ts` | the ten tuning panel copies (stage 5) |
