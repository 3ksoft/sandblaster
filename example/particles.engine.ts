/**
 * Engine definition for the particles example.
 *
 * Kept apart from the browser entry point so the same definitions can be linked
 * without a DOM or a GPU — that is what `bun run report:examples` does to
 * produce the artifact report for this demo. Nothing here touches `document`,
 * `navigator` or a `GPUDevice`.
 */

import { scope } from "@schema-pop/schema";
import { wgsl } from "@schema-pop/schema";
import { locations, Sandblaster } from "../src";

export const PARTICLE_COUNT = 20_000;
export const WORKGROUP_SIZE = 64;

export function createParticlesEngine(format: GPUTextureFormat) {
	const $ = scope({
		...wgsl.import(),
		...locations(["vec2f", "vec4f"], [0, 1]),
		Particle: {
			position: "vec2f",
			velocity: "vec2f",
		},
		// Exactly 16 bytes of scalars, so the std430 layout Sandblaster analyzes is
		// also a valid std140 uniform layout.
		Frame: {
			dt: "f32",
			time: "f32",
			aspect: "f32",
			pointSize: "f32",
		},
	});

	const engine = Sandblaster.create($);

	const seeded = Array.from({ length: PARTICLE_COUNT }, (_, index) => {
		const angle = (index / PARTICLE_COUNT) * Math.PI * 2;
		const radius = 0.15 + 0.65 * Math.sqrt((index * 2654435761 % 1000) / 1000);
		return {
			position: [Math.cos(angle) * radius, Math.sin(angle) * radius],
			velocity: [-Math.sin(angle) * 0.35, Math.cos(angle) * 0.35],
		};
	});

	const particles = engine.buffer(engine.type("Particle"), {
		label: "particles",
		count: PARTICLE_COUNT,
		value: seeded,
	});

	const frame = engine.buffer(engine.type("Frame"), {
		label: "frame",
		value: { dt: 0, time: 0, aspect: 1, pointSize: 0.004 },
	});

	const simulate = engine.compute({
		label: "simulate",
		resources: {
			particles,
			frame: { resource: frame, buffer: { type: "uniform" } },
		},
		includes: [/* wgsl */ `
fn attract(position: vec2f, dt: f32) -> vec2f {
	let toCenter = -position;
	let distance = max(length(toCenter), 0.05);
	return normalize(toCenter) * (0.6 / distance) * dt;
}`],
		compute: {
			params: engine.type({ id: "global_invocation_id" }),
			workgroupSize: WORKGROUP_SIZE,
			code: /* wgsl */ `
let index = id.x;
if (index >= ${PARTICLE_COUNT}u) {
	return;
}

var particle = particles[index];
particle.velocity += attract(particle.position, frame.dt);
particle.velocity *= 0.999;
particle.position += particle.velocity * frame.dt;

// Wrap at the edges of clip space so the swarm never escapes the viewport.
if (abs(particle.position.x) > 1.0) { particle.position.x = -particle.position.x; }
if (abs(particle.position.y) > 1.0) { particle.position.y = -particle.position.y; }

particles[index] = particle;`,
		},
	});

	const draw = engine.render({
		label: "draw",
		resources: {
			// Read-only in the vertex stage: the same buffer the compute pass writes.
			particles: { resource: particles, buffer: { type: "read-only-storage" } },
			frame: { resource: frame, buffer: { type: "uniform" } },
		},
		vertex: {
			params: engine.type({
				vertexIndex: "vertex_index",
				instanceIndex: "instance_index",
			}),
			returns: engine.type({
				position: "builtin_position",
				offset: "location0_vec2f",
				tint: "location1_vec4f",
			}),
			code: /* wgsl */ `
// Two triangles per particle, expanded from the vertex index alone.
var corners = array<vec2f, 6>(
	vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
	vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
);
let corner = corners[vertexIndex];
let particle = particles[instanceIndex];
let size = vec2f(frame.pointSize / frame.aspect, frame.pointSize);

out.offset = corner;
out.tint = vec4f(
	0.35 + 0.65 * clamp(length(particle.velocity), 0.0, 1.0),
	0.45,
	0.95 - 0.35 * clamp(length(particle.position), 0.0, 1.0),
	1.0,
);
out.position = vec4f(particle.position + corner * size, 0.0, 1.0);`,
		},
		fragment: {
			params: engine.type({
				offset: "location0_vec2f",
				tint: "location1_vec4f",
			}),
			returns: engine.type({ color: "location0_vec4f" }),
			code: /* wgsl */ `
// Round off the quad and fade towards its edge.
let falloff = 1.0 - smoothstep(0.4, 1.0, length(offset));
if (falloff <= 0.0) {
	discard;
}
out.color = vec4f(tint.rgb * falloff, falloff);`,
			targets: [{
				format,
				blend: {
					color: { srcFactor: "src-alpha", dstFactor: "one", operation: "add" },
					alpha: { srcFactor: "zero", dstFactor: "one", operation: "add" },
				},
			}],
		},
		primitive: { topology: "triangle-list" },
	});

	return { engine, particles, frame, simulate, draw };
}
