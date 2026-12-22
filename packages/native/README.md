# @sandblaster/native

Compile a TypeScript compute program into a Linux x86-64 executable with
scriptc 0.6.0 and Dawn. Bun runs the linker and code generator at build time.
The executable needs a Vulkan driver and loader. It runs without a JS host.

The WebGPU bindings and compute runtime originated in Chomato. This checkout
builds them independently. The native package is local to the Sandblaster
repository and uses its sibling `src/runtime` sources.

## Build and test on NixOS

Run from the root of a configured Sandblaster checkout. The first native build
caches its dependencies under `packages/native/vendor`:

- Dawn: pinned headers and static library, checked against the archive SHA-256;
- `stb_image.h` (PNG, JPEG): one pinned header, checked against its SHA-256;
- libwebp v1.6.0 (WebP): cloned from chromium.googlesource.com, checked
  against the tag's commit and built with cmake as `libwebpdecoder.a`.

```sh
bun run build
(cd packages/native && bun install --frozen-lockfile && bun link)
export LD_LIBRARY_PATH="$(nix eval --raw nixpkgs#vulkan-loader.outPath)/lib:${LD_LIBRARY_PATH:-}"
nix shell nixpkgs#clang nixpkgs#binutils nixpkgs#cmake nixpkgs#ninja -c bun run test:native
```

cmake and ninja are needed only while `vendor/libwebp` is missing. With the
tools and the Vulkan loader already available, run `bun run test:native`
directly. It runs three executables:

- `compute-smoke`: buffers, compute pipelines, error scopes and timestamps
  through the C shim;
- `texture-smoke`: texel copies, compute through sampled, sampler and storage
  texture bindings, array layer views, and PNG, JPEG and WebP decoding;
- `runtime-smoke`: links a small Sandblaster program, compiles the generated
  module, dispatches once and checks that a GPU counter changes from 1234 to 0.

`bun test` (also part of the root `bun run check`) checks without a GPU that
the C signatures in `native/chg.c` match the FFI table and that the enum
tables in `src/enums.ts` match the vendored `webgpu.h`.

To exercise the existing cloud-compute artifact, set an absolute path.
This compiles every compute pass that uses buffers exclusively and runs
only `clearInactiveParticleCounter`. The game does not need to be running.

```sh
CLOUD_ARTIFACT="$HOME/Projects/games/cloud-compute/packages/game/public/game.artifact.json" \
  nix shell nixpkgs#clang nixpkgs#binutils -c bun run --cwd packages/native test:runtime
```

## SDL3 window experiment

The [GUI demo](../gui/README.md#sdl3-demo) uses Bun FFI and a separate
`build/window.so` linked to SDL3 and the same pinned Dawn library. Build it
with `bun run build:window` in this directory with clang++ available.
The compute bindings and their scriptc builds do not depend on SDL.

## Terminal rendering demo

From the repository root on NixOS, after installing the native dependencies:

```sh
env -u NO_COLOR COLORTERM=truecolor nix shell nixpkgs#clang nixpkgs#binutils nixpkgs#cmake nixpkgs#ninja -c \
  bun run --cwd packages/native demo:terminal
```

The demo builds `packages/native/build/terminal`, a native executable you can
rerun directly. **Space** pauses or resumes the animation and **Q** quits.
The linked WGSL compute pass draws an animated “Powered by Sandblaster”
logo into a GPU buffer at terminal resolution, capped at 320×180.
[TUI SDK](https://github.com/vercel-labs/tui)
displays the readback as colored half blocks, with two pixels per cell. The
demo targets 30 FPS and updates its viewport when the terminal resizes.
Use 80×24 or larger for the stacked logo. Short panels such as 115×13
show the emblem and title side by side.

For a game splash, include [sandblaster.wgsl](../../example/sandblaster.wgsl)
in a fragment or compute shader. Call `sandblasterSplash(uv, aspect, seconds)`
with normalized top-left UVs and the display width divided by its height.
The six-second loop returns display RGB for an unorm target. Use 3 seconds
for the static logo or stop after one cycle for a startup screen.

## Consume a game artifact

After `bun link`, run the following in a separate native project directory.
Keep the loader environment from the build step.

```sh
sandblaster-native "$HOME/Projects/games/cloud-compute/packages/game/public/game.artifact.json" \
  generated.ts clearInactiveParticleCounter
```

Pass additional program labels to include more compute passes. Selection keeps
their referenced buffers and the original resource IDs. Without labels the
entire input must be compatible. The generated module embeds WGSL and typed
layout data, with relative imports to real source paths for scriptc. Regenerate
after moving the project, updating the checkout or changing the artifact.

Save this entry as `main.ts`.

```ts
import { artifact, gpu, SandblasterRuntime } from "./generated.ts";

const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
if (!adapter) throw new Error("No GPU");
const device = await adapter.requestDevice({ label: "counter" });
const engine = SandblasterRuntime.fromArtifact(artifact, {
  buffers: [{ label: "inactive-particle-counter", readback: true }],
});
const result = await engine.compile({ device });
if (result.status !== "ok") throw new Error(result.programs[0]!.message);
const counter = engine.resource("inactive-particle-counter");
counter.writeBytes(new Uint8Array([210, 4, 0, 0]));
const clear = engine.computeProgram("clearInactiveParticleCounter");
engine.computePass(pass => pass.run(clear, { workgroups: [1, 1, 1] }));
const bytes = await counter.readBytes();
console.log(new DataView(bytes.buffer).getUint32(0, true));
engine.destroy();
device.destroy();
```

```sh
native="$HOME/Projects/sandblaster/packages/native"
nix shell nixpkgs#clang nixpkgs#binutils -c \
  "$native/node_modules/.bin/scriptc" build main.ts --ffi "$native/ffi.json" -o counter
./counter
```

## Textures and images

Textures, views and samplers follow the WebGPU API: `createTexture`,
`createView`, `createSampler`, texture, storage texture and sampler layout
entries, `writeTexture` and the three texel copies. A bind group entry takes a
buffer binding, a buffer, a sampler, a view or a texture (its default view).

Images replace `createImageBitmap()`. `decodeImage(bytes)` decodes PNG, JPEG
or WebP natively. The pixels reach the GPU without passing through TypeScript.

```ts
import { readFileSync } from "node:fs";
import { decodeImage } from "@sandblaster/native";
import { TextureUsage } from "@sandblaster/native/flags";

const image = decodeImage(new Uint8Array(readFileSync("base.webp")));
const texture = device.createTexture({
  size: [image.width, image.height],
  format: "rgba8unorm-srgb",
  usage: TextureUsage.TEXTURE_BINDING | TextureUsage.COPY_DST,
});
device.queue.copyExternalImageToTexture({ source: image }, { texture }, [image.width, image.height]);
image.close();
```

`copyExternalImageToTexture` supports `flipY`, a source origin and
`premultipliedAlpha`. It writes the decoded RGBA8 bytes unchanged, so the
destination must be `rgba8unorm` or `rgba8unorm-srgb`. A 2048×2048 TRELLIS
WebP decodes in about 90 ms.

## Boundaries

- `@sandblaster/core/project` exposes `toRuntimeArtifact`, `runtimeArtifactModule`
  and `runtimeRecordModule` for build tools. Record codecs support scalar and
  enum fields. The runtime exposes byte buffers. Supply sizes, initial contents,
  readback flags and dispatch order in the application.
- `@sandblaster/core/runtime` exposes the compute runtime for standard WebGPU
  hosts. Keep native globals out of browser TypeScript projects that declare
  DOM WebGPU types. Use the generated module in scriptc entries.
- The bindings support buffers, textures, samplers, compute pipelines and
  copies. Render pipelines, render passes and surface presentation remain
  unsupported.
- `SandblasterRuntime` runs compute programs with buffer bindings, dynamic
  offsets, resource overrides, direct and indirect dispatch. It does not yet
  bind textures or samplers, and rejects pipeline override constants.
- The Dawn shim uses a single calling thread and completes async operations
  before returning. Buffer mapping returns a byte copy. Pipelines, layouts,
  bind groups, samplers and texture views retain native references for the
  process lifetime. Reuse them. `createView()` returns the same view for equal
  descriptors. `texture.destroy()` frees GPU memory; later use of the texture
  is a validation error, not a crash.
- Change FFI signatures in `scripts/gen-ffi.ts` and `native/chg.c` together,
  then run `bun run build` in this package to regenerate both FFI files and
  rebuild the shim. `test/ffi.test.ts` fails when the two disagree.
