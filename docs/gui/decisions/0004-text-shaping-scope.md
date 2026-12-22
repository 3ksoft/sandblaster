# ADR-0004 — Text shaping scope

Status: **accepted**
Date: 2026-12-21

## Context

Shaping turns characters into positioned glyphs: cmap lookup, kerning, ligatures, mark
positioning, contextual forms, right-to-left runs. What we need now is Latin text with Polish
diacritics in game UI and tools. Polish letters (ą ę ł ó ś ż ź ć ń) are precomposed in Unicode,
so NFC normalization plus cmap covers them without mark positioning.

The first vector prototype mapped characters directly to glyphs without kerning.

## Options

1. **Own minimal shaper.** NFC, cmap, pair kerning from `kern` and GPOS pair adjustment, no
   ligatures, left to right only. Small, pure TypeScript, works in scriptc. Fails on scripts
   that need contextual shaping (Arabic, Indic) and on emoji sequences.
2. **HarfBuzz.** harfbuzzjs (WebAssembly) in the browser, the C library through FFI in native
   builds, like Dawn. Full shaping. Two integrations to maintain, a WebAssembly payload, and its
   output must be mapped onto our glyph indices.
3. **Option 1 now, behind an interface that HarfBuzz can implement later.**

## Decision

Use option 3. The TypeScript shaper maps NFC Latin clusters to glyph indices with
advances, offsets and source ranges. A replaceable shaper provides pair adjustments.
The build uses opentype.js to expand horizontal GPOS PairPos lookups for Latin
into sorted rows over the compiled subset. Legacy kern is the fallback when
there are no applicable GPOS pair lookups. Runtime code reads compiled data only.

## Consequences

- Left-to-right Latin with precomposed Polish characters. Missing characters
  raise an error. There is no font fallback, ligature substitution or mark positioning.
- Each weight and style uses its own font file. The prototype picks one face per run.
- PairPos formats 1 and 2 support first-glyph xAdvance only. The compiler rejects
  GPOS extension lookups. Broader shaping needs a separate implementation.
