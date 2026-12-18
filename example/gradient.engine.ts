/**
 * Engine definition for the gradient example.
 *
 * Kept apart from the browser entry point so the same definitions can be linked
 * without a DOM or a GPU — see `bun run report:examples`.
 */

import { scope } from "@schema-pop/schema";
import { wgsl } from "@schema-pop/schema";
import { locations, Sandblaster } from "../src";

export function createGradientEngine(format: GPUTextureFormat) {
	// Builtins come from schema-pop's WGSL vocabulary; @location aliases are
	// generated into this application's own scope.
	const $ = scope({
		...wgsl.import(),
		...locations(["vec2f", "vec4f"]),
	});

	const engine = Sandblaster.create($);

	const gradient = engine.render({
		label: "gradient",
		vertex: {
			// One oversized triangle covering the viewport, derived from the vertex
			// index alone — no vertex buffers involved.
			params: engine.type({ vertexIndex: "vertex_index" }),
			returns: engine.type({
				position: "builtin_position",
				uv: "location0_vec2f",
			}),
			code: /* wgsl */ `
let x = f32((vertexIndex << 1u) & 2u);
let y = f32(vertexIndex & 2u);
out.uv = vec2f(x, y);
out.position = vec4f(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.0, 1.0);`,
		},
		fragment: {
			params: engine.type({ uv: "location0_vec2f" }),
			returns: engine.type({ color: "location0_vec4f" }),
			code: /* wgsl */ `
let tint = vec3f(uv.x, uv.y, 0.35 + uv.x * 0.35);
out.color = vec4f(pow(tint, vec3f(1.0 / 2.2)), 1.0);`,
			targets: [{ format }],
		},
		primitive: { topology: "triangle-list" },
	});

	return { engine, gradient };
}
