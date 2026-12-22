# ADR-0002 — Glyphs are rasterized with Slug

Status: **accepted**
Date: 2026-12-21

## Context

Text is the hardest part of a GUI, and rasterization is the first piece of it to settle. Options:

| Option | For | Against |
|---|---|---|
| Bitmap atlas (Canvas, FreeType, stb_truetype) | Sharp small text with hinting, cheap per pixel | One atlas per size and scale; blurry under zoom and rotation; a rasterizer per platform |
| MSDF atlas | Scales well | Artifacts on sharp corners and thin strokes; offline generation tool; still an atlas |
| Slug ([Lengyel, JCGT 2017](https://jcgt.org/published/0006/02/02/)) | Exact coverage from outlines at any transform; no atlas; same data everywhere | No hinting; cost grows with pixels times curves per band; no CPU code in the reference repo |

Slug's [reference repository](https://github.com/EricLengyel/Slug) is MIT or Apache-2.0, and its
patent has been dedicated to the public domain. Distributed software that uses it must give credit.

`packages/vector` ports the pixel shader to WGSL and compiles DejaVu Serif into curve and band data.
At 68 px, with zoom and rotation, it matches Canvas 2D drawing the same font with the same advances.

## Decision

The GUI engine rasterizes glyphs with Slug on WebGPU. No bitmap or MSDF atlas is built.

## Consequences

- Text keeps its shape under any 2D transform: zoomed editors, text in the game world, rotation.
- Only TrueType `glyf` outlines (quadratic) are supported. CFF/OTF cubic outlines would need
  conversion to quadratics; not planned.
- No hinting. Small UI text (11–13 px) is softer than system text. Stage 1 measures this and
  decides on mitigations: size snapping so that size × cap height is an integer (the README's
  suggestion), or a texture cache for static text.
- Cost per pixel is a loop over the curves of one horizontal and one vertical band. Stage 1
  benchmarks a page of small text. Mobile GPUs (Adreno 610) are the risk.
- Credit to Eric Lengyel goes into the credits of every distributed game or app. The vector
  package already ships `SLUG-LICENSE.txt` with its generated data.
- The font compiler (curves, bands, sorting) is our own code; the reference repo has none.
