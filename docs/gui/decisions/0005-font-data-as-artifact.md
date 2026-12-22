# ADR-0005 — Font data is a sandblaster scope and a baked artifact

Status: **proposed**
Date: 2026-12-21

## Context

The vector prototype writes `font.json` (advances, bounds, band offsets) and `font.bin`
(curves as eight f32 each, then u32 band headers and curve indices). The WGSL structs `Curve`,
`Instance` and `View` are written by hand to match. Nothing checks that the two sides agree.

Sandblaster exists to make one ArkType scope the source of truth for CPU data, buffer layouts and
generated WGSL. Salina and krystal already bake linked WGSL and data into artifacts at build time.

## Decision

Font data (glyph records, curves, bands, line metrics) and the text instance records are described
by a sandblaster scope. The font compiler runs at build time and bakes its output into an artifact.
Shaders get their struct declarations from the scope, not from hand-written WGSL.

## Consequences

- Layout mismatches between the compiler, the CPU text engine and the shader become type or build
  errors.
- A native executable embeds compiled fonts and never parses TrueType at run time.
- The format can change freely between versions: stale artifacts are rejected like other artifacts.
- Format choices still to settle while doing it: f16 curves (`unpack2x16float`, core WGSL) versus
  f32; endpoint sharing between consecutive curves; band count per glyph chosen from its curve
  count instead of a fixed eight.
- Storage buffers stay the default over textures. The Adreno 610 quirk in
  `docs/device-quirks.md` concerns struct member offsets, not top-level arrays, but the curve
  buffer exceeds 32 KiB and has not been checked on that device.
