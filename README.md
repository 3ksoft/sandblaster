# Sandblaster v2 — first vertical slice

This is a clean rewrite prototype centered on the new lifecycle:

```text
Scope<$>
  → Type
  → Resource / Compute definition
  → link()                 (pure, unit-testable)
  → serialize() / deserialize()  (optional AOT JSON boundary)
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

## AOT linked artifacts

`link()` can be moved entirely to build time. `serialize()` emits a versioned JSON artifact containing generated WGSL, manifests, pipeline state and the physical `LayoutPlan` for every buffer. `deserialize()` binds that artifact to an otherwise identical runtime definition, after which `compile()` skips linking and schema analysis.

```ts
// build
const linked = engine.link();
const json = engine.serialize(linked);

// runtime (string or imported JSON object)
engine.deserialize(json);
await engine.compile({ device });
```

The artifact starts with `{ format: "sandblaster", version: 1 }`. Buffer ids, schema root names, representations and counts are checked against the runtime definition before compilation, so stale artifacts fail explicitly. Runtime-only fields such as external `GPUBuffer` objects and initial values remain on the runtime resource descriptor and are not serialized.

## Tests

```bash
bun test
bun run typecheck
```

`test/link.test.ts` requires no GPU. `test/compile.test.ts` uses a fake `GPUDevice` and tests lifecycle, group gaps, pipeline creation and dispatch math. `test/artifact.test.ts` covers the AOT JSON roundtrip and stale-artifact rejection.

## Render pipeline slice

Fullscreen rendering works without textures, samplers or vertex buffers:

```ts
const vertexParams = engine.type({ vertexIndex: "vertex_index" });
const vertexReturns = engine.type({
  position: "builtin_position",
  uv: "location0_vec2f",
});
const fragmentParams = engine.type({ uv: "location0_vec2f" });
const fragmentReturns = engine.type({ color: "location0_vec4f" });

const fullscreen = engine.render({
  vertex: {
    params: vertexParams,
    returns: vertexReturns,
    code: `
let x = f32((vertexIndex << 1u) & 2u);
let y = f32(vertexIndex & 2u);
out.uv = vec2f(x, y);
out.position = vec4f(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.0, 1.0);`,
  },
  fragment: {
    params: fragmentParams,
    returns: fragmentReturns,
    code: `out.color = vec4f(uv, 0.25, 1.0);`,
    targets: [{ format: canvasFormat }],
  },
});

await engine.compile({ device });

engine.submit((encoder) => {
  encoder.render({
    colorAttachments: [{
      view: context.getCurrentTexture().createView(),
      clearValue: { r: 0, g: 0, b: 0, a: 1 },
      loadOp: "clear",
      storeOp: "store",
    }],
  }, (pass) => {
    pass.setPipeline(fullscreen);
    pass.draw(3);
  });
});
```

Shader-IO keywords such as `location0_vec2f` are application vocabulary, not
part of the Sandblaster package (the former `src/scope.ts` was dropped). The
tests and examples define them locally as a WGSL value type decorated with
`@location(0)`:

```ts
const location0_vec2f = wgsl.type("vec2f").configure({
	description: "@location(0)",
	category: "shader-type:vec2f",
});
```

When a stage has `returns`, Sandblaster generates its output structure,
predeclares `out`, and appends `return out`. The stage body only assigns fields
such as `out.position` and `out.color`.

Render resources use the same buffer resource-use descriptors as compute.
Their generated bind-group visibility is currently `VERTEX | FRAGMENT`.

## API direction notes

The Salina compatibility spike established three intended API directions:

1. A `Sandblaster` instance should augment its owning ArkType scope with the
   Sandblaster shader vocabulary. Calls such as
   `engine.type({ id: "global_invocation_id" })` must work without constructing
   a separate builtins scope. The temporary `$builtins` scope in the Salina
   example is migration scaffolding, not the target API.
2. Packed versus native WGSL representation belongs to the resource definition,
   not an individual resource use. A use should describe pipeline-local access
   semantics such as group and read-only versus writable storage. The current
   `resourceUse.representation` field is an exploratory implementation and is
   expected to move to `engine.buffer(...)`.
3. Explicit `types` and `codecs` are useful escape hatches for dependencies that
   cannot yet be inferred. In the target model, include objects will carry their
   own schema-type and codec-helper dependencies, allowing the linker to collect
   them transitively. The explicit fields should remain available for custom raw
   WGSL and migration adapters.
