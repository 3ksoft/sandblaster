# Running WebGPU headless

How to run sandblaster, salina and the games built on them without a window: in
tests, in scripts and for agents. It covers three ways to do it, the `tools/frames.ts`
reference, and what we already know about headless Chromium on Linux.

## Which way to run

| what you need | how | GPU | browser | what it proves |
|---|---|---|---|---|
| Engine logic: descriptors, bind groups, dispatch counts, encoded bytes | `bun run check` in sandblaster ([fake device](#fake-device-sandblaster-tests)) | none | no | the right WebGPU calls with the right arguments; no shader runs |
| Numbers from real shaders: generated pack/unpack and accessors, physics, compute results, timings | `bun run test:gpu` in sandblaster, `bun run test` in salina ([Dawn in Node](#dawn-in-node)) | real (Vulkan) | no | the WGSL runs and produces the expected data; no canvas, no DOM |
| Pixels, a whole page, HUD, a game after N steps | `bun tools/frames.ts <url>` ([headless Chromium](#headless-chromium-toolsframests)) | real (Vulkan) | yes | what the user would see, plus console and page state |

Start from the cheapest one that can answer the question. A wrong bind group layout
shows up under the fake device; a wrong solver step shows up under Dawn; a wrong
blend mode or a missing HUD shows up only in frames.

## Headless Chromium: `tools/frames.ts`

One file with no dependencies. It starts Chromium with a fresh profile, drives it over
the raw DevTools Protocol, and writes PNG frames from the real GPU. It works for any
WebGPU page: sandblaster examples, the salina sandbox, games. Run it from anywhere:

```sh
bun ~/Projects/sandblaster/tools/frames.ts <url> [options]
```

Requirements: `chromium` on `PATH` (or `CHROME_BIN`), and a Vulkan driver. On this
machine both come from the NixOS config. Don't write a per-project
playwright or CDP screenshot script. If something is missing, add an option here.

### Recipes

One screenshot of a running dev server:

```sh
bun tools/frames.ts http://127.0.0.1:5173/
```

Start the dev server too, and stop it at the end. `--start` runs only when the URL
does not answer yet, and it kills the whole process group afterwards (vite under
`bun run` included):

```sh
bun tools/frames.ts http://127.0.0.1:5199/example/particles.html \
  --start "bunx vite --port 5199 --strictPort"
```

Pin the port with `--strictPort`. Otherwise vite moves to another port while the
tool keeps waiting on the one in the URL.

A time sequence: 8 frames, 20 animation frames apart, cropped to the canvas:

```sh
bun tools/frames.ts http://127.0.0.1:5173/ --frames 8 --raf 20 --canvas canvas
```

A deterministic sequence: pause the simulation and advance it yourself between shots
(salina's `AppEngine` exposes `window.engine` with `isPaused` and `stepOnce()`):

```sh
bun tools/frames.ts http://127.0.0.1:5173/ --wait "!!window.engine" \
  --setup "engine.isPaused = true" --frames 8 \
  --step "(() => { for (let k = 0; k < 10; k++) engine.stepOnce(); })()"
```

Read state back. The `--eval` result goes to `result.json` and stdout as JSON:

```sh
bun tools/frames.ts http://127.0.0.1:5173/ --wait "!!window.engine" \
  --eval "({ paused: engine.isPaused, canvases: document.querySelectorAll('canvas').length })"
```

Longer scripts go in a file passed as `@path`. The file holds **one expression**,
not statements (see [JS options](#js-options)), so wrap a block in an async arrow:

```js
// warmup.js
(async () => {
  engine.isPaused = true;
  for (let k = 0; k < 120; k++) engine.stepOnce();
  return "stepped 120";
})()
```

```sh
bun tools/frames.ts http://127.0.0.1:5173/ --wait "!!window.engine" --setup @warmup.js
```

### Options

| option | default | meaning |
|---|---|---|
| `<url>` | required | page to open; `http(s)`, `file:` and others work, but only `http(s)` is checked for reachability |
| `--out DIR` | `./frames/<ISO time>` | output directory, created if missing |
| `--size WxH` | `1280x720` | window size and device metrics; `devicePixelRatio` is always 1 |
| `--wait JS` | `!!document.querySelector("canvas")` | poll every 200 ms until truthy; fails at once on a page exception unless `--allow-errors` |
| `--setup JS\|@file` | — | run once after `--wait`; may be async; the result is logged as `[setup] …` |
| `--settle N` | `10` | animation frames to let pass after setup, before the first shot |
| `--frames N` | `1` | number of screenshots |
| `--raf K` | `30` | animation frames between shots (ignored when `--step` is given) |
| `--step JS\|@file` | — | runs before every shot except the first; `i` is the shot number (1, 2, …) |
| `--canvas SEL` | — | crop every shot to this element's box, measured once before the first shot |
| `--eval JS\|@file` | — | runs after the last shot; the JSON result goes to `result.json` and stdout |
| `--start CMD` | — | if the URL does not answer, run `CMD` in its own process group and kill it at the end |
| `--timeout S` | `90` | limit for each wait (server, page load, `--wait`, every CDP call) |
| `--allow-errors` | off | page exceptions don't fail the run |
| `--headed` | off | show a window (needs `DISPLAY` or Wayland); for comparing with headless |

Environment: `CHROME_BIN` (defaults to `chromium`).

#### JS options

`--wait`, `--setup`, `--step` and `--eval` run in the page as **expressions**, wrapped
in an async function, so `await` works and the value comes back:

- `--setup "engine.isPaused = true"` works, and so does `--setup "await engine.ready"`.
- `--setup "a(); b()"` does not. Use `(() => { a(); b(); })()` or the comma operator.
- `@file` follows the same rule: one expression, usually an async IIFE.
- Return values must be JSON-serializable. A DOM node or GPU object comes back as `{}` or `undefined`.
- `await __input(method, params)` sends real input: any `Input.<method>` of the Chrome DevTools
  Protocol. Events made with `dispatchEvent` type no text and move neither the focus nor the clipboard.

  ```js
  await __input("dispatchKeyEvent", { type: "keyDown", key: "w", code: "KeyW", text: "w", windowsVirtualKeyCode: 87 });
  await __input("dispatchKeyEvent", { type: "keyUp", key: "w", code: "KeyW", windowsVirtualKeyCode: 87 });
  await __input("dispatchMouseEvent", { type: "mousePressed", x: 40, y: 60, button: "left", buttons: 1, clickCount: 1 });
  ```

  `tools/pageCheck.ts` runs a script of checks on a page of a package, with helpers for keys, clicks and
  compositions from `tools/pageInput.js`. See `packages/gui/test/host/` for an example.

### Output and exit codes

The run directory contains:

- `frame-0000.png`, `frame-0001.png`, …
- `console.log`: page console messages, uncaught exceptions (`[pageerror]`), browser
  errors and warnings (`[network:error]`, `[rendering:warning]`…), the tool's own
  `[frames] …` lines and the `[setup]` result
- `index.html`: a contact sheet of all frames with a link to the log
- `result.json`: only with `--eval`

stderr streams the same log live. stdout ends with the directory path and a summary
line such as `3 PNG, WebGPU: nvidia ampere`. With `--eval`, the JSON result is printed first.

| exit | when |
|---|---|
| 0 | all shots written, no page exceptions (or `--allow-errors`) |
| 1 | a page exception, no WebGPU adapter, a timeout, a missing `--canvas` element, or a JS option threw; the reason is the last `[frames] BŁĄD:` line in `console.log` |
| 2 | usage: no URL, an option without a value, or the URL unreachable without `--start` |

On exit 1 the directory and `console.log` are still written, so read the log first.
Exit 2 stops before Chromium starts: the message goes to stderr and the directory stays empty.

### How a run goes

1. Start the server if needed (`--start`), then Chromium with a temp profile and
   `--enable-unsafe-webgpu --ignore-gpu-blocklist`. On Linux it also adds
   `--enable-features=Vulkan --use-angle=vulkan --disable-vulkan-surface`.
2. Before the page loads, inject a `getContext` hook that tags every canvas that gets
   a `webgpu` context.
3. Load the page, then probe `navigator.gpu.requestAdapter()` until it returns an
   adapter (up to 20 s) and log it (`[frames] WebGPU: nvidia ampere`). If the first
   probe failed, the page itself got `null` (a hook on `requestAdapter` records it), or
   the page has already thrown, reload the page once on the warm GPU.
4. `--wait`, then `--setup`, then `--settle` frames.
5. For each shot: `--step` (or `--raf` frames), then the capture. Inside a
   `requestAnimationFrame` callback, copy each tagged canvas with `toDataURL`, set the
   copy as that canvas's CSS background, and push the canvas's own (empty) layer out
   of view with `object-position`. After two frames, take `Page.captureScreenshot`
   and restore the styles. Position, scaling and layering with the HUD stay as on
   screen.
6. `--eval`, write `index.html` and `console.log`, kill Chromium and the server.

### Making a page easy to drive

- **Expose a handle on `window`.** Salina's `AppEngine` puts itself on `window.engine`
  (`isPaused`, `stepOnce()`, `alive`). Games often expose their own handle, so check
  their `main.ts`. Without a handle, `--wait` can only look at the DOM.
- **Render every animation frame, or let the tool trigger the render.** The capture
  reads the canvas in its own `requestAnimationFrame` callback. A page that renders
  only on demand (once at start, then on resize or input) has already presented
  by then, and `toDataURL` returns an empty canvas. Only the HTML around it shows. This
  is the case for `example/gradient`. Ask for a render in a rAF callback from
  `--step`. It is registered before the capture's callback, so it runs in the same
  frame. Since the first shot has no step, take two and use the last:

  ```sh
  bun tools/frames.ts http://127.0.0.1:5199/example/gradient.html --frames 2 \
    --step "requestAnimationFrame(() => dispatchEvent(new Event('resize')))"
  ```

  Calling `draw()` directly from `--step` is not enough, because the frame is
  presented before the capture runs.
- **Rendering continues while paused.** Salina keeps drawing every rAF in pause, so a
  paused scene still captures correctly.
- **Throw on real failures.** Uncaught exceptions fail the run, so the tool doubles as
  a smoke test. Swallowed errors only show up as console lines.

### What we know about headless Chromium on Linux

Don't rediscover these:

- `--enable-features=Vulkan --use-angle=vulkan --disable-vulkan-surface` gives a real
  adapter (here `nvidia ampere`) instead of SwiftShader. With `--headed`, the tool
  drops only `--disable-vulkan-surface`.
- In that mode **WebGPU canvases are left out of page screenshots** (blank or black).
  No flag combination fixes this, which is why the tool swaps in the CSS background.
- `toDataURL` reads a WebGPU canvas correctly. `drawImage` and `createImageBitmap`
  return an empty image.
- **A fresh GPU process rejects the first `requestAdapter()`** (`kTransientFailure` at
  `CreateCommandBuffer`), so the page gets `null`. You'll see the page's own
  "no adapter" exception and a `[rendering:warning] A valid external Instance
  reference no longer exists.` line in the log, then `[frames] GPU nie był gotowy
  przy starcie strony — przeładowanie`. This is expected: the reload resets the error
  count, and the run continues. It does not mean WebGPU is missing.
- Background throttling is off (`--disable-background-timer-throttling`,
  `--disable-renderer-backgrounding`…), so rAF keeps running at about 60 fps with no window.

### Troubleshooting

| symptom | cause and fix |
|---|---|
| exit 2, `… nie odpowiada` | no server on that URL: start it, or add `--start "…"` |
| `--start` then a timeout waiting for `serwer …` | the server came up on a different port; use `--strictPort` or match the URL |
| `WebGPU niedostępne (brak adaptera)` after 20 s | no Vulkan adapter at all: check the driver (`nix shell nixpkgs#vulkan-tools -c vulkaninfo --summary`) and `CHROME_BIN`; compare with `--headed` |
| timeout on `--wait …` | the expression never became truthy: check `console.log` for a page error and check the handle's name in the game's `main.ts` |
| shot shows the HUD but an empty canvas | the page renders on demand, see [Making a page easy to drive](#making-a-page-easy-to-drive) |
| crop is off | `--canvas` is measured once before the first shot; a canvas that moves or resizes later keeps the old box |
| `brak elementu <sel>` | the `--canvas` selector matched nothing at measure time |
| `--setup: SyntaxError …` | statements instead of an expression, see [JS options](#js-options) |

## Dawn in Node

Two suites run on a real GPU without a browser (Node + Dawn from npm `webgpu`):

- `bun run test:gpu [name pattern]` in sandblaster: does the generated WGSL see the same
  values in a buffer as the CPU codec (`test/gpu/layout.suite.ts`). To add a layout, add an
  entry to `CASES`. The harness is `tools/testGpu.ts`, `tools/gpuEnv.ts` and `test/gpu/device.ts`.
- `bun run test` in salina: physics (`packages/engine/src/testing/node.ts`,
  `packages/engine/scripts/test.ts`, `packages/engine/scripts/gpuEnv.ts`).

If you build one elsewhere, start from either. Lessons learned there:

- **Run it under Node, not Bun.** Through Bun's N-API, the Dawn binding crashes the
  process on the first `createShaderModule` after buffers exist (segfault, futex, or
  `std::system_error: Invalid argument`). Salina's runner bundles the suite with Bun,
  which handles TS, `?raw` imports and aliases, and runs the bundle with `node`
  (`NODE_BIN` overrides it). The `webgpu` addon stays external.
- **Keep the `GPU` instance from `create([])` referenced** for the whole run. If GC
  collects it, the native instance disappears under a live device and the process
  segfaults mid-compile.
- **`libvulkan.so.1` must be on `LD_LIBRARY_PATH` when the process starts.** Dawn
  `dlopen`s it, and on NixOS `/run/opengl-driver/lib` has only the ICDs, not the
  loader. Without it, `requestAdapter()` returns `null`. `gpuEnv.ts` takes
  `LD_LIBRARY_PATH` as-is when it already has the loader (`nix develop`, direnv).
  Otherwise it runs `nix build nixpkgs#vulkan-loader`, caches the path, and sets it
  for the child process. Watch out for 32-bit loader builds in the store
  (`wrong ELF class: ELFCLASS32`).
- **Don't pass `adapter.limits` wholesale** to `requestDevice()`, because Dawn segfaults.
  Request only the features you need (salina takes `timestamp-query` when present).
- **Dawn keeps the event loop alive**, so the run needs `--test-force-exit`. Start the
  bundle with plain `node --test-force-exit suite.js`, not with `node --test`: there the
  suite is a child process that quits before its output is read, and the last tests
  silently disappear from the report.
- **Validation errors don't throw.** Dawn drops the whole command buffer, so nothing
  happens and nothing fails. Listen for `uncapturederror`, collect the messages,
  and fail the test after `queue.onSubmittedWorkDone()`.
- No DOM and no canvas. Tests that need one are skipped there and run in the
  sandbox's `/tests` page in the browser.

## Fake device (sandblaster tests)

`bun run check` runs typecheck and `bun test` with no GPU at all.
`test/fakeDevice.ts` is a structural stand-in for `GPUDevice` that records every
call: buffer, texture and sampler descriptors, layouts, bind groups, shader modules,
pipelines, passes, dispatches, draws, `queue.writeBuffer` bytes, query sets. You can
inject shader compilation messages (`shaderDiagnostics`) and failing pipelines to
test the diagnostics path.

It can prove that the engine asks WebGPU for the right things. It cannot prove that
the WGSL compiles in a real implementation or computes the right values; use Dawn or
frames for that.
