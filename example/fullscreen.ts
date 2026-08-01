import { scope } from "arktype";
import { Sandblaster, sandblaster } from "../src";

export async function createFullscreenRenderer(
	device: GPUDevice,
	format: GPUTextureFormat,
) {
	const $ = scope({ ...sandblaster.import() });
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
