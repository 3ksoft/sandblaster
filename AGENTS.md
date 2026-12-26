# sandblaster — agent notes

Typed WebGPU compute + render engine: one ArkType scope is the source of truth for CPU data,
buffer layouts and generated WGSL. Human-facing docs and the full API: `README.md`.

## Where it sits

```text
@schema-pop/{schema,core}  ──►  @sandblaster/core  ──►  salina (engine, renderer)
                                                   ──►  krystal (webgpu)
                                                   ──►  games using it directly
```

- Upstream is schema-pop (WGSL vocabulary, layout analyzer), consumed as its built `dist/`.
  It owns the layout plan: wrong offsets, sizes or strides are fixed there. All WGSL text is
  generated here (`src/wgslEmit.ts`, `src/accessors.ts`) from that plan, which is read-only.
  Only `src/wgslLayout.ts` knows how plan bytes map to words and bits: change that in one place,
  then run `bun run test:gpu` (text snapshots don't notice a wrong offset).
- **Consumers get `dist/`, not `src/`** (`exports` → `./dist/index.js`, wired by `bun link`).
  After changing `src/`, run `bun run build` (or `bun run link:local`), or nothing downstream changes.
- salina and krystal bake linked WGSL into generated artifacts (`*.artifact.generated.ts`).
  A change to the linker, the vocabulary or the artifact format reaches them only after their
  own artifact rebuild. Stale artifacts are rejected by `fromArtifact()`.

## Commands

```sh
bun run check        # typecheck (tsgo) + bun test — no GPU needed (test/fakeDevice.ts)
bun run test:gpu     # generated WGSL vs the CPU codec on a real GPU (Dawn in Node), a few seconds
bun run build        # dist/ for consumers
bun run example      # vite with example/gradient and example/particles
bun run report <artifact.json>   # HTML inspector of a linked artifact
```

## Layout

`src/engine.ts` (Sandblaster class, lifecycle), `linker.ts` (pure, device-free link), `wgslEmit.ts`
(layout plan → WGSL types and pack/unpack), `accessors.ts` (per-field accessors of packed buffers),
`wgslLayout.ts` (plan bytes → words, bits and WGSL types; the read/write generator both share),
`wgslUse.ts` (which stage reaches which binding), `limits.ts` (device limits checked while linking), `wgsl.ts`, `vocabulary.ts`, `arktype.ts`
(scope → WGSL types), `compute.ts`, `render.ts`, `resource.ts`, `texture.ts`, `sandometer.ts` (GPU timestamp profiler), `report.ts` (artifact inspector).
Tests map one-to-one to these areas; see the table in `README.md`.

## Headless frames: `tools/frames.ts`

Use this to see what any WebGPU page renders (sandblaster examples, salina sandbox, games):
screenshots, frame sequences, console log, state via `--eval`. It runs on the real GPU with no
window and no dependencies. Do not write per-project playwright/CDP screenshot scripts; add the
missing option here instead.

```sh
bun tools/frames.ts <url> --help
bun tools/frames.ts http://127.0.0.1:5173/ --wait "!!window.engine" \
  --setup "engine.isPaused = true" --frames 8 \
  --step "(() => { for (let k = 0; k < 10; k++) engine.stepOnce(); })()"
```

Output: `frame-NNNN.png`, `console.log`, `index.html` contact sheet, `result.json` (with `--eval`).
Exit code ≠ 0 on page exceptions. Salina's `AppEngine` exposes `window.engine` (`isPaused`,
`stepOnce()`; rendering continues while paused). Games often expose their own handle, so check `main.ts`.

What we already know about headless Chromium on Linux (don't rediscover):

- `--enable-features=Vulkan --use-angle=vulkan --disable-vulkan-surface` gives a real adapter,
  but **WebGPU canvases are left out of page screenshots** (blank or black). No flag combination fixes it.
  The tool tags `webgpu` canvases (a `getContext` hook), copies each with `toDataURL`, paints the copy
  as the canvas's CSS background and pushes the canvas's own layer away with `object-position`.
  HUD and layering stay as on screen.
- In that mode `toDataURL` reads a WebGPU canvas correctly; `drawImage` and `createImageBitmap` return empty.
- A fresh GPU process rejects the first `requestAdapter()` (`kTransientFailure`), so the page gets
  `null`. The tool probes until an adapter appears and reloads the page. This does not mean WebGPU is missing.
  The page's "no adapter" exception from before the reload in `console.log` is expected.
- The copy happens in the tool's own rAF callback. A page that renders only on demand (e.g. `example/gradient`)
  captures as an empty canvas with the HUD around it. Trigger the render in a rAF from `--step`, use
  `--frames 2` and take the last shot. Calling `draw()` directly is not enough.
- JS options (`--wait`, `--setup`, `--step`, `--eval`, `@file`) are one expression, not statements.
- Real keys, clicks, touch and IME: `await __input("dispatchKeyEvent", { … })` in a JS option (`docs/headless.md`).

Full guide (recipes, options, exit codes, troubleshooting, Dawn in Node, fake device): `docs/headless.md`.

## GUI and text

Work on the GUI engine (`packages/gui`), text rendering (`packages/vector`, Slug) or the tuning
panel and kit starts at `docs/gui/plan.md`: stages, status, and the decisions in
`docs/gui/decisions/` (ADRs). Do not reopen an accepted ADR in passing; supersede it with a new one.

## Device quirks

WebGPU bugs on real devices that constrain generated WGSL, with reproductions: `docs/device-quirks.md`.
Read it before you change struct layout or atomics. Known now: on Adreno 610, storage struct
members at offset ≥ 32 KiB are mis-addressed; on Safari iOS, `atomicCompareExchangeWeak` does not compile.
