# @sandblaster/vector

An experimental 2D WGSL port of [Eric Lengyel's Slug algorithm](https://github.com/EricLengyel/Slug).
The top panel draws a TrueType font with Canvas 2D. The lower panel computes coverage from
quadratic outlines on the GPU. Both use positions from the same CPU text layout.

Run from the repository root with root dependencies installed.

```sh
cd packages/vector
bun install --frozen-lockfile
bun run dev
```

Use a WebGPU browser on localhost. Try 12 px at 1×, then rotate OQ8 at 84 px.
Large samples intentionally clip to the viewport. Reset restores the initial fit.
Without WebGPU only the reference panel works.

## Typefaces

The header switches Text, Pixels and Benchmark between DejaVu Serif and
Intel One Mono. Each family has Regular, Bold, Italic and Bold Italic from separate
TTFs. Try `/?style=bolditalic&sample=AV%20To%20WA` and toggle Kerning, or choose
Paragraph and click a letter in either panel to position the caret. Wrap uses
the canvas width minus 24 px per side. One face is active per sample.
The Intel TTFs are unchanged copies from `config-builder/fonts/intel-one-mono/fonts/ttf`
with its [OFL](fonts/intel/OFL.txt). Its generated geometry, outlines, browser
font and license live in `public/generated/intel/`. The command-line benchmark
uses the default DejaVu Serif.

## Pipeline

- `bun run font` parses all eight faces with opentype.js. The compiler builds eight bands per
  axis, skips parallel lines and sorts curve references by the furthest control coordinate.
- `public/generated/font.json` holds advances, bounds in em, band offsets and the split
  position in floats. The little-endian binary starts with eight f32 values per curve
  (three points and padding), followed by u32 band headers and curve indices.
- The demo uses raw WebGPU storage buffers and one instanced draw. The shader expands
  each quad by one device pixel for 2D antialiasing. It supports nonzero and even-odd winding.
- Sandometer reports the mean of 24 timestamped render passes including the clear.
  Sampling stops after each batch. Timestamp quantization can dominate small samples.
  This measures neither layout nor Canvas time.

The compiler covers available characters from U+0020 through U+017F excluding controls, and "✓".
The Latin LTR shaper uses NFC, cmap and horizontal pair kerning. The compiler
flattens GPOS PairPos (format 1 or 2, first glyph xAdvance) or legacy kern into
sorted rows indexed by original glyph ID. Extension lookups are unsupported.
No ligatures, fallback fonts, hinting in Slug, CFF cubics or perspective transforms.
The artifact is experimental and tied to this renderer.

`new TextEngine(font)` in `src/text.ts` provides `layout(text, size, maxWidth, kern)`
and `measure` in the same units as size. Use `hitTest(layout, x, y)` and
`caretRect(layout, caret)` from the top left. Carets use UTF-16 offsets in the
original string and a line index to disambiguate soft breaks. LF, spaces and
hard wrapping of long words are supported. Missing characters throw.

## SVG gallery

Open `/?svg` or `/?svg=ikona2`. Native SVG goes through the browser's image decoder
and Canvas drawImage. Slug consumes the separate svg.bin and svg.json artifacts.
Both panels share zoom, rotation and a centered square viewport.

| Sample | What to inspect |
|---|---|
| Orbit | Rotated elliptical arcs and ring occlusion |
| Fox | Straight edges, sharp points and touching shapes |
| Tide | Cubic and smooth cubic joins |
| Target | Nested contours with both fill rules |
| Bloom | Rotated quadratic petals |
| Prism | Translucent overlaps in document order |
| Ikona2 | Local references, inherited strokes, linear and radial gradients |

Add trusted SVG files to `public/samples`, register them in `src/compileSvg.ts`
and run `bun run svg` before reloading. The supplied Ikona2 fixture comes from
`spzoz-jaroslaw/assets/ikona2.svg`. The two ornament references at −150° and 210°
overlap in the source and are drawn in order.

This importer covers the samples, not the full SVG standard. Use paths, circles,
groups, inline presentation attributes, hex colors, local use references and
object bounding box gradients with numeric stops. No CSS, filters, masks, text,
external resources or general gradient transforms. Arc and cubic conversion
is approximate. Skia via @napi-rs/canvas expands strokes at build time.
The WebGPU renderer draws each layer as an instance in one pass.

## Small text comparison

Open `/?pixels` for Canvas fillText vs Slug at every integer size from 6 to 12 px
plus 11.5 px. Choose DPR 1, 2 or 3 independently of the display.
Both methods default to a shared whole-pixel baseline and the same fractional advances.
The offset menu moves Slug alone by half a device pixel. For example,
`/?pixels&dpr=1&shift=-0.5` moves Slug upward. The Text tab centers its baseline
relative to the viewport, so it can have a different subpixel phase.
Choose Path2D (`/?pixels&path`) to fill the raw TrueType outlines with Canvas instead.
This bypasses the browser's text rasterizer. The zoom control scales the captured
pixels with nearest-neighbor sampling. Hover to inspect both alpha values.

Slug sizing uses the top of the flat capital H as the cap height. It rounds
that height to the nearest device pixel. Uniform mode scales each glyph about
its advance midpoint and baseline. Vertical mode keeps the original width.
Both preserve advances. Optical weight takes the square root of coverage.
These experiments apply to Pixels only. Try `/?pixels&caps&snap=vertical`
or append `&optical`. Hover over a size label for the resulting cap height.

The difference map encodes the absolute 8-bit alpha difference as opacity.
Orange indicates more ink in Canvas and blue more in Slug. The mean and the
fraction above 32 exclude pixels transparent in both. These statistics describe
agreement between rasterizers, not readability. Capture the full data from the root
with the dev server running, optionally adding `&path` or changing the DPR.

```sh
bun tools/frames.ts 'http://localhost:5173/?pixels&dpr=1' --size 1440x960 \
  --wait '!!window.pixelReport' --eval 'window.pixelReport'
bun tools/frames.ts 'http://localhost:5173/?pixels' --size 1680x1150 \
  --wait '!!window.pixelReport' --eval @packages/vector/test/tuning.js
```

The tuning sweep gives each of the eight sizes equal weight in the mean.
The ink ratio divides summed Slug alpha by summed Canvas alpha over all sizes.

## GPU benchmark

Open `/?bench` to run the matrix and download JSON, or run `bun run bench`
from this package. The command builds the demo and uses the repository's
`tools/frames.ts` with Vite preview on port 5287. See `build/benchmark/result.json`
for raw nanoseconds and `build/benchmark/frame-0000.png` for the table.

Each scene draws into a 1280 × 720 logical offscreen texture at DPR 1 and 2.
Text counts exclude spaces. The fixed text uses word wrapping and a fixed line pitch.
SVG instances count individual layers, so 256 copies of Ikona2 draw 26,112 quads.
Each case warms up for 10 passes and measures 60 more in batches of 10.
Sandometer brackets one load/draw/store pass per sample. A separate untimed
pass clears the target first. Layout, buffer uploads, presentation and CPU
submission time are excluded. Results measure repeated GPU work with warm caches.
The median averages the middle pair and p95 uses the nearest rank. Zero samples
from timer quantization remain in the distribution. Check zeroSamples before
interpreting small times. The headless command fails for entirely unresolved cases.

## Verification

Run `bun run check` and `bun run build` here. With Vite running on port 5173,
capture the second frame from the repository root.

```sh
bun tools/frames.ts http://localhost:5173/ --wait '!!window.draw' \
  --settle 60 --frames 2 --step 'requestAnimationFrame(window.draw)'
```

With the same dev server, compare all samples against Chromium at DPR 1.
The script reports the mean absolute RGB channel difference in 8-bit units over
pixels where either image differs from white, and counts pixels above 30.

```sh
bun tools/frames.ts 'http://localhost:5173/?svg' --wait '!!window.draw' \
  --eval @packages/vector/test/compare.js
```

The adapted shader is covered by [the MIT notice](SLUG-LICENSE.txt).
Generated assets include both the Slug and DejaVu license files.
