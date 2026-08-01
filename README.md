# Sandblaster v2 — first vertical slice

This is a clean rewrite prototype centered on the new lifecycle:

```text
Scope<$>
  → Type
  → Resource / Compute definition
  → link()                 (pure, unit-testable)
  → compile({ device? })   (WebGPU materialization)
  → computePass()
```

## Implemented

- A real `Scope<$>` is the only ArkType vocabulary source.
- `engine.type` and `engine.define` are the bound parsers from that scope.
- Buffers and shader params accept already parsed `Type` objects.
- Buffer descriptors retain native WebGPU fields and infer `size`/`usage`.
- Resource-use semantics live in the compute descriptor, not on the type.
- `group` is public and defaults to `0`.
- `binding` numbers are generated deterministically per group.
- `link()` exports only resource type roots, relying on ArkType to include dependencies.
- schema-pop generates layouts, WGSL types and pack/unpack helpers.
- Compute entry points are generated from typed builtin params and a short body.
- `compile()` creates buffers, bind group layouts, bind groups, shader modules and compute pipelines.
- `computePass()` supports linear, direct and indirect dispatch.
- Buffer upload and optional readback use schema-pop runtime codecs.
- Lifecycle states prevent adding definitions after compilation.

## Intentionally deferred

- Uniform buffers / mixed std140 + std430 modules.
- Textures and samplers.
- Includes.
- Vertex and fragment stages.
- Build-time file emission (the pure `link()` result is the starting point).
- `Sandblaster.create(definitions)` scope inference shorthand.

Uniforms currently fail explicitly instead of silently using a wrong physical representation.

## Resource use

Shorthand writable storage in group 0:

```ts
resources: {
  particles,
}
```

Read-only storage in a manually selected group, using native WebGPU fields:

```ts
resources: {
  particles: {
    resource: particles,
    group: 2,
    buffer: {
      type: "read-only-storage",
      hasDynamicOffset: false,
    },
    offset: 0,
  },
}
```

There is no public numeric `binding` field. `link()` assigns it from declaration order within each group and exposes the result in the manifest.

## Tests

```bash
bun test
bun run typecheck
```

`test/link.test.ts` requires no GPU. `test/compile.test.ts` uses a fake `GPUDevice` and tests lifecycle, group gaps, pipeline creation and dispatch math.
