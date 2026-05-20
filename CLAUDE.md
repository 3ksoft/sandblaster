# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
# Development server (opens at localhost:3000)
bun run dev

# Production build (outputs to /pajonk/ base path)
bun run build

# Format code (Biome)
bun run format

# Regenerate GPU codec from schema (Codec.ts, gpu.md, WGSL structs)
bun run generate
```

The project uses **Bun** as the package manager and runtime. Do not use npm or pnpm.

## Architecture Overview

This is a 2D WebGPU physics simulator (mine simulator roadmap). The stack is Vue 3 + Vite + TypeScript, with all heavy computation on the GPU via compute shaders.

### Data Flow

```
Vue UI → EditorEngine → AppEngine → Physics (GPU) → Renderer (GPU)
                                  ↕
                              ECS World (miniplex)
```

### Core Layers

**`src/core/`** — Application and editor logic
- `AppEngine.ts` — Main loop, GPU sync (`syncToGPU` / `syncFromGPU`), fixed-timestep accumulator (60 Hz, max 5 catchup steps). Exposes `window.engine` for debugging.
- `EditorEngine.ts` — Extends `AppEngine`; adds mouse/keyboard handling, tool dispatch, terrain mesh rebuild via `OffscreenCanvas` (128×74 px density mask → particle mesh).
- `ecs.ts` — Single `miniplex` `World<Entity>` instance; all game objects live here.
- `types.ts` — All entity component types defined with `arktype`. `Entity` is a fully-partial intersection of all component types. Changing `Entity` shape here propagates everywhere.
- `constants.ts` — `BOUNDS` (world size), `PHYSICS_CONFIG` (dt, substeps, iterations), material appearance IDs.

**`src/physics/`** — GPU physics engine
- `Physics.ts` — Facade. Owns all GPU buffers; calls `PhysicsState` (CPU-side mirror), `PhysicsQueries`, `PhysicsUtils`. The `step()` method encodes a full frame of compute passes: MPM fluid (P2G→grid solve→G2P), XPBD integrate → solveConstraints (graph-colored, alternating direction) → solveCollisions.
- `PhysicsState.ts` — CPU-side `ArrayBuffer` mirrors for every GPU buffer. All `set*` methods write into these; `Physics.step()` uploads them at the start of each frame. Graph coloring for constraint parallelism lives here (`assignColor`).
- `Codec.ts` — **Auto-generated.** Binary serialize/deserialize for every GPU struct. Do not edit manually; regenerate with `bun run generate` after changing `src/schema/gpu.ts`.
- `wgsl/` — WGSL shaders concatenated into one module: `structs.wgsl → sdf.wgsl → interop.wgsl → helpers.wgsl → xpbd.wgsl → mpm.wgsl → coupling.wgsl`.

**`src/schema/`** — Schema-driven GPU codec generation
- `gpu.ts` — Source of truth for GPU struct layouts using `arktype` + `@schema-pop/schema`. Defines `Particle`, `Constraint`, `Obstacle`, `MpmParticle`, `SimulationParams`, etc.
- `cli.ts` — Runs `bun run generate` to emit `Codec.ts`, `gpu.md` (memory layout docs), and aligned WGSL struct definitions.
- `gpu.md` — Auto-generated memory layout reference (offsets, sizes, alignment). Consult this when editing WGSL shaders that read/write these structs.

**`src/render/`** — WebGPU rendering
- `Renderer.ts` — Multiple render pipelines: particles, constraints (lines), gizmos, soft meshes (with optional texture), MPM fluid, velocity debug, smoke. Shares GPU buffers directly with `Physics` (no copies at render time).
- `render.wgsl` — Vertex/fragment shaders for all render pipelines.
- `SmokeSim.ts` / `smoke.wgsl` — Separate compute+render pipeline for smoke simulation.

**`src/mesh/`** — Mesh extraction
- `BrowserMeshExtractor.ts` — Converts bitmap pixel data (from `OffscreenCanvas`) to a Delaunay-triangulated particle mesh using `d3-delaunay` + `simplify-js` + `earcut`.

**`src/gui/`** — Vue UI
- `views/EditorView.vue` — Top-level editor; instantiates `EditorEngine`, wires callbacks.
- Components in `components/` are standard Vue SFCs using `@nuxt/ui` + Tailwind CSS v4.

### Physics Systems

**XPBD** (Extended Position-Based Dynamics) — rigid/soft body constraints. Constraint coloring enables parallel GPU solving: each color-group can be dispatched independently because no constraint in a group shares a particle. Alternating forward/backward pass each iteration removes Gauss-Seidel direction bias.

**MPM** (Material Point Method) — continuum fluid/granular simulation. Grid resolution: `MPM_GRID_RES` (from `types.ts`), domain: 32×32 world units. P2G → grid velocity solve → G2P each substep.

**Coupling** — `coupled_collision` pass runs before MPM P2G to apply XPBD particle forces on MPM grid cells.

### Key Invariants

- **Struct layout is auto-generated.** If you change a struct in `src/schema/gpu.ts`, run `bun run generate` to regenerate `Codec.ts` and the WGSL struct definitions. The WGSL `structs.wgsl` must match `gpu.md` offsets exactly — mismatches cause silent GPU corruption.
- **CPU mirrors are always uploaded at frame start.** `PhysicsState` buffers are the authority; GPU results are async-read back via staging buffer and merged into `state.particlesBuffer` with a one-frame lag.
- **Constraint index `-1` means "disabled".** The constructor in `PhysicsState` pre-fills all `idxA` fields with `-1` (little-endian `i32`).
- **Graph coloring limit.** `MAX_COLORS` bind groups are pre-created at init. If `assignColor` throws, increase `MAX_COLORS` in `types.ts`.
- The `@schema-pop/*` packages are local `link:` dependencies — they are not on npm.
