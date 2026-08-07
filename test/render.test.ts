import { describe, expect, test } from "bun:test";
import { scope } from "arktype";
import { location, locations, Sandblaster } from "../src";
import { createFakeDevice } from "./fakeDevice";
import { wgsl } from "@schema-pop/schema";

// Shader-IO location keywords are application vocabulary, not part of any
// package scope. locations() generates them for spreading into one.
const shaderIO = locations(["vec2f", "vec4f"]);

function createFullscreenEngine() {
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
			targets: [{ format: "bgra8unorm" }],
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
	test("binds render resources with vertex and fragment visibility", async () => {
		const $ = scope({
			...wgsl.import(),
			...shaderIO,
			Data: { value: "u32" },
		});
		const engine = Sandblaster.create($);
		const data = engine.buffer(engine.type("Data"));
		const vertexParams = engine.type({ vertexIndex: "vertex_index" });
		const vertexReturns = engine.type({ position: "builtin_position" });
		const fragmentReturns = engine.type({ color: "location0_vec4f" });
		engine.render({
			resources: {
				data: { resource: data, group: 1, buffer: { type: "read-only-storage" } },
			},
			vertex: {
				params: vertexParams,
				returns: vertexReturns,
				code: "out.position = vec4f(0.0, 0.0, 0.0, 1.0);",
			},
			fragment: {
				returns: fragmentReturns,
				code: "out.color = vec4f(1.0);",
				targets: [{ format: "bgra8unorm" }],
			},
		});

		const linked = engine.link().programs[0]!;
		expect(linked.manifest.bindings[0]!.group).toBe(1);
		expect(linked.manifest.bindings[0]!.binding).toBe(0);
		expect(linked.manifest.bindings[0]!.visibility).toBe(3);

		const { device, log } = createFakeDevice();
		await engine.compile({ device });
		const entries = [...(log.bindGroupLayouts.at(-1)!.entries as Iterable<GPUBindGroupLayoutEntry>)];
		expect(entries[0]!.visibility).toBe(3);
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
