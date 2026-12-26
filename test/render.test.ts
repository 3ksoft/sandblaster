import { describe, expect, test } from "bun:test";
import { scope } from "@schema-pop/schema";
import { location, locations, Sandblaster } from "../src";
import { createFakeDevice } from "./fakeDevice";
import { GPU_TEXTURE_USAGE } from "../src/gpu";
import { wgsl } from "@schema-pop/schema";

// Shader-IO location keywords are application vocabulary, not part of any
// package scope. locations() generates them for spreading into one.
const shaderIO = locations(["vec2f", "vec4f"]);

function createFullscreenEngine(targets: unknown[] = [{ format: "bgra8unorm" }]) {
	const $ = scope({ ...wgsl.import(), ...shaderIO });
	const engine = Sandblaster.create($);
	const vertexParams = engine.type({ vertexIndex: "vertex_index" });
	const vertexReturns = engine.type({
		position: "builtin_position",
		uv: "location0_vec2f",
	});
	const fragmentParams = engine.type({ uv: "location0_vec2f" });
	const fragmentReturns = engine.type({ color: "location0_vec4f" });
	const render = engine.render({
		label: "fullscreen",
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
			code: "out.color = vec4f(uv, 0.25, 1.0);",
			targets: targets as never,
		},
		primitive: { topology: "triangle-list" },
	});
	return { engine, render };
}

describe("Sandblaster render pipeline", () => {
	test("links vertex and fragment interfaces into a complete WGSL module", () => {
		const { engine, render } = createFullscreenEngine();
		const linked = engine.link().programs[0]!;
		expect(linked.kind).toBe("render");
		expect(render.source).toContain("@vertex");
		expect(render.source).toContain("@builtin(vertex_index) vertexIndex: u32");
		expect(render.source).toContain("@builtin(position) position: vec4f");
		expect(render.source).toContain("@location(0) uv: vec2f");
		expect(render.source).toContain("@fragment");
		expect(render.source).toContain("@location(0) color: vec4f");
		expect(render.source).toContain("var out: _sandblaster_vertex_output_0;");
		expect(render.source).toContain("return out;");
	});

	test("creates a GPURenderPipeline and executes encoder.render()", async () => {
		const { engine, render } = createFullscreenEngine();
		const { device, log } = createFakeDevice();
		await engine.compile({ device });

		expect(render.ready).toBe(true);
		expect(log.renderPipelines).toHaveLength(1);
		expect(log.renderPipelines[0]!.vertex.entryPoint).toBe("vertexMain");
		expect(log.renderPipelines[0]!.fragment?.entryPoint).toBe("fragmentMain");

		engine.submit((encoder) => {
			encoder.render({
				colorAttachments: [{
					view: {} as GPUTextureView,
					clearValue: { r: 0, g: 0, b: 0, a: 1 },
					loadOp: "clear",
					storeOp: "store",
				}],
			}, (pass) => {
				pass.setPipeline(render);
				pass.draw(3);
			});
		});

		expect(log.renderPasses).toHaveLength(1);
		expect(log.draws).toEqual([[3, 1, 0, 0]]);
		expect(log.submits).toBe(1);
	});
	test("fills in the canvas format for targets declared without one", async () => {
		const { engine } = createFullscreenEngine([{ writeMask: 0xf }]);
		const { device, log } = createFakeDevice();
		expect(() => engine.canvasFormat).toThrow(/compile/);
		await engine.compile({ device, canvasFormat: "rgba8unorm" });
		expect(engine.canvasFormat).toBe("rgba8unorm");
		expect(log.renderPipelines[0]?.fragment?.targets).toEqual([{ writeMask: 0xf, format: "rgba8unorm" }]);
		// The artifact keeps the target unresolved, so it is machine-independent.
		const artifact = engine.serialize(engine.link());
		expect(artifact).not.toContain("rgba8unorm");
	});

	test("defaults the canvas format to bgra8unorm without a navigator", async () => {
		const { engine } = createFullscreenEngine([{}]);
		const { device, log } = createFakeDevice();
		await engine.compile({ device });
		expect(engine.canvasFormat).toBe("bgra8unorm");
		expect(log.renderPipelines[0]?.fragment?.targets).toEqual([{ format: "bgra8unorm" }]);
	});

	test("a binding is visible only to the stages that reach it", async () => {
		const $ = scope({
			...wgsl.import(),
			...shaderIO,
			Data: { value: "u32", level: "u8" },
		});
		const engine = Sandblaster.create($);
		const data = engine.buffer(engine.type("Data"));
		const cells = engine.buffer(engine.type("Data"), { representation: "packed", count: 4 });
		const readOnly = (resource: typeof data | typeof cells) =>
			({ resource, group: 1, buffer: { type: "read-only-storage" } }) as const;
		engine.render({
			resources: {
				inVertex: readOnly(data),
				inFragment: readOnly(data),
				inBoth: readOnly(data),
				inHelper: readOnly(data),
				inAccessor: readOnly(cells),
				inComment: readOnly(data),
				unused: readOnly(data),
			},
			includes: [
				"fn outer() -> u32 { return inner(); }",
				"fn inner() -> u32 { return inHelper.value; }",
				"fn neverCalled() -> u32 { return unused.value; }",
			],
			vertex: {
				params: engine.type({ vertexIndex: "vertex_index" }),
				returns: engine.type({ position: "builtin_position" }),
				code: `
					// inComment.value
					/* inComment /* zagnieżdżony */ inComment */
					let a = inVertex.value + inBoth.value + inAccessor_level(0u);
					out.position = vec4f(f32(a), 0.0, 0.0, 1.0);`,
			},
			fragment: {
				returns: engine.type({ color: "location0_vec4f" }),
				code: "out.color = vec4f(f32(inFragment.value + inBoth.value + outer()));",
				targets: [{ format: "bgra8unorm" }],
			},
		});

		const linked = engine.link().programs[0]!;
		expect(linked.manifest.bindings.every((binding) => binding.group === 1)).toBe(true);
		expect(linked.manifest.bindings.map((binding) => binding.binding)).toEqual([0, 1, 2, 3, 4, 5, 6]);
		const [none, vertex, fragment] = [0, 1, 2];
		expect(Object.fromEntries(linked.manifest.bindings.map((b) => [b.name, b.visibility]))).toEqual({
			inVertex: vertex,
			inFragment: fragment,
			inBoth: vertex | fragment,
			inHelper: fragment,
			inAccessor: vertex,
			inComment: none,
			unused: none,
		});

		const { device, log } = createFakeDevice();
		await engine.compile({ device });
		const entries = [...(log.bindGroupLayouts.at(-1)!.entries as Iterable<GPUBindGroupLayoutEntry>)];
		expect(entries.map((entry) => entry.visibility)).toEqual([1, 2, 3, 2, 1, 0, 0]);
	});

	test("links, materializes and rebinds sampled textures and samplers", async () => {
		const $ = scope({ ...wgsl.import(), ...shaderIO });
		const engine = Sandblaster.create($);
		const colorTexture = engine.texture({
			label: "base-color",
			size: [4, 4],
			format: "rgba8unorm",
		});
		const colorSampler = engine.sampler({ magFilter: "linear", minFilter: "linear" });
		const render = engine.render({
			resources: {
				baseColor: {
					resource: colorTexture,
					texture: { sampleType: "float", viewDimension: "2d" },
				},
				baseSampler: {
					resource: colorSampler,
					sampler: { type: "filtering" },
				},
			},
			vertex: {
				params: engine.type({ vertexIndex: "vertex_index" }),
				returns: engine.type({ position: "builtin_position", uv: "location0_vec2f" }),
				code: "out.position = vec4f(0.0, 0.0, 0.0, 1.0); out.uv = vec2f(0.0);",
			},
			fragment: {
				params: engine.type({ uv: "location0_vec2f" }),
				returns: engine.type({ color: "location0_vec4f" }),
				code: "out.color = textureSample(baseColor, baseSampler, uv);",
				targets: [{ format: "bgra8unorm" }],
			},
		});

		engine.link();
		expect(render.source).toContain("var baseColor: texture_2d<f32>");
		expect(render.source).toContain("var baseSampler: sampler");
		const { device, log } = createFakeDevice();
		const result = await engine.compile({ device });
		expect(result.status).toBe("ok");
		expect(log.textures[0]!.usage & GPU_TEXTURE_USAGE.TEXTURE_BINDING).toBeTruthy();
		expect(log.samplers).toHaveLength(1);
		const entries = [...(log.bindGroupLayouts[0]!.entries as Iterable<GPUBindGroupLayoutEntry>)];
		expect(entries[0]!.texture).toEqual({ sampleType: "float", viewDimension: "2d" });
		expect(entries[1]!.sampler).toEqual({ type: "filtering" });

		const bindGroupsBeforeResize = log.bindGroups.length;
		colorTexture.resize([8, 6]);
		engine.rebindResources();
		expect(log.textures.at(-1)!.size).toEqual([8, 6]);
		expect(log.bindGroups.length).toBe(bindGroupsBeforeResize + 1);
	});

	test("adopts a replacement for an externally owned texture", async () => {
		const $ = scope({ ...wgsl.import(), ...shaderIO });
		const engine = Sandblaster.create($);
		const { device, log } = createFakeDevice();
		const first = device.createTexture({ size: [4, 4], format: "rgba16float", usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING });
		const field = engine.texture({ label: "field", size: [4, 4], format: "rgba16float", texture: first });
		const owned = engine.texture({ label: "owned", size: [4, 4], format: "rgba8unorm" });
		engine.render({
			resources: {
				field: { resource: field, texture: { sampleType: "float" } },
				owned: { resource: owned, texture: { sampleType: "float" } },
			},
			vertex: {
				params: engine.type({ vertexIndex: "vertex_index" }),
				returns: engine.type({ position: "builtin_position" }),
				code: "out.position = vec4f(0.0, 0.0, 0.0, 1.0);",
			},
			fragment: {
				returns: engine.type({ color: "location0_vec4f" }),
				code: "out.color = textureLoad(field, vec2i(0), 0) + textureLoad(owned, vec2i(0), 0);",
				targets: [{ format: "bgra8unorm" }],
			},
		});
		expect((await engine.compile({ device })).status).toBe("ok");

		const second = device.createTexture({ size: [8, 6], format: "rgba16float", usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING });
		field.adopt(second);
		engine.rebindResources();
		expect(field.gpu).toBe(second);
		const entries = [...(log.bindGroups.at(-1)!.entries as Iterable<GPUBindGroupEntry>)];
		expect((entries[0]!.resource as unknown as { texture: GPUTexture }).texture).toBe(second);

		expect(() => owned.adopt(second)).toThrow("engine-owned");
		const wrong = device.createTexture({ size: [8, 6], format: "rgba8unorm", usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING });
		expect(() => field.adopt(wrong)).toThrow("format");
	});

	test("links storage textures for compute programs", async () => {
		const $ = scope({ ...wgsl.import() });
		const engine = Sandblaster.create($);
		const volume = engine.texture({
			label: "volume",
			size: [4, 4, 4],
			dimension: "3d",
			format: "rgba16float",
		});
		const compute = engine.compute({
			resources: {
				volume: {
					resource: volume,
					texture: {
						storageTexture: {
							access: "write-only",
							format: "rgba16float",
							viewDimension: "3d",
						},
					},
				},
			},
			compute: {
				params: engine.type({ id: "global_invocation_id" }),
				workgroupSize: 1,
				code: "textureStore(volume, vec3i(id), vec4f(1.0));",
			},
		});

		engine.link();
		expect(compute.source).toContain("var volume: texture_storage_3d<rgba16float, write>");
		const { device, log } = createFakeDevice();
		const result = await engine.compile({ device });
		expect(result.status).toBe("ok");
		expect(log.textures[0]!.usage & GPU_TEXTURE_USAGE.STORAGE_BINDING).toBeTruthy();
		const entry = [...(log.bindGroupLayouts[0]!.entries as Iterable<GPUBindGroupLayoutEntry>)][0]!;
		expect(entry.storageTexture).toEqual({
			access: "write-only",
			format: "rgba16float",
			viewDimension: "3d",
		});
	});

	test("places shared WGSL includes before the generated entry points", () => {
		const $ = scope({ ...wgsl.import(), ...shaderIO });
		const engine = Sandblaster.create($);
		const render = engine.render({
			includes: ["fn tint(uv: vec2f) -> vec4f { return vec4f(uv, 0.0, 1.0); }"],
			vertex: {
				params: engine.type({ vertexIndex: "vertex_index" }),
				returns: engine.type({
					position: "builtin_position",
					uv: "location0_vec2f",
				}),
				code: "out.position = vec4f(0.0, 0.0, 0.0, 1.0);\nout.uv = vec2f(0.0);",
			},
			fragment: {
				params: engine.type({ uv: "location0_vec2f" }),
				returns: engine.type({ color: "location0_vec4f" }),
				code: "out.color = tint(uv);",
				targets: [{ format: "bgra8unorm" }],
			},
		});

		engine.link();
		expect(render.source).toContain("fn tint(uv: vec2f)");
		expect(render.source.indexOf("fn tint")).toBeLessThan(
			render.source.indexOf("@vertex"),
		);
	});
});

describe("shader-IO location vocabulary", () => {
	test("decorates a WGSL value type with its location attribute", () => {
		const $ = scope({ ...wgsl.import(), uv: location(2, "vec2f") });
		const engine = Sandblaster.create($);
		const render = engine.render({
			vertex: {
				params: engine.type({ vertexIndex: "vertex_index" }),
				returns: engine.type({ position: "builtin_position", coords: "uv" }),
				code: "out.position = vec4f(0.0, 0.0, 0.0, 1.0);\nout.coords = vec2f(0.0);",
			},
		});

		engine.link();
		expect(render.source).toContain("@location(2) coords: vec2f");
	});

	test("generates the cross product of locations and value types", () => {
		const vocabulary = locations(["vec2f", "f32"], [0, 1]);
		expect(Object.keys(vocabulary).sort()).toEqual([
			"location0_f32",
			"location0_vec2f",
			"location1_f32",
			"location1_vec2f",
		]);
	});

	test("rejects a negative location", () => {
		expect(() => location(-1, "vec4f")).toThrow(/non-negative integer/);
	});
});
