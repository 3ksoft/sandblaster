import { scope } from "arktype";
import { wgsl } from "@schema-pop/schema";
import { Sandblaster } from "../src";

// Shader-IO location keywords are example-local vocabulary since src/scope.ts
// was dropped: a WGSL value type decorated with an @location(0) attribute.
const location0_vec2f = wgsl.type("vec2f").configure({
	description: "@location(0)",
	category: "shader-type:vec2f",
});
const location0_vec4f = wgsl.type("vec4f").configure({
	description: "@location(0)",
	category: "shader-type:vec4f",
});

export async function createFullscreenRenderer(
	device: GPUDevice,
	format: GPUTextureFormat,
) {
	const $ = scope({
		...wgsl.import(),
		location0_vec2f,
		location0_vec4f,
	});
	const engine = Sandblaster.create($);
	const vertexParams = engine.type({ vertexIndex: "vertex_index" });
	const vertexReturns = engine.type({
		position: "builtin_position",
		uv: "location0_vec2f",
	});
	const fragmentParams = engine.type({ uv: "location0_vec2f" });
	const fragmentReturns = engine.type({ color: "location0_vec4f" });

	const pipeline = engine.render({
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
			targets: [{ format }],
		},
	});

	await engine.compile({ device });
	return { engine, pipeline };
}
