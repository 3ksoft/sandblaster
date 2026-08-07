/**
 * Compute and render sharing one buffer and one command buffer.
 *
 * Every frame: a uniform is written from the CPU, a compute pass integrates a
 * storage buffer of particles, and a render pass draws those same particles by
 * reading the buffer in the vertex stage. Both passes go into a single
 * submission, and a Samdoneter probe reports what each of them cost on the GPU.
 */

import { scope } from "arktype";
import { wgsl } from "@schema-pop/schema";
import { locations, Sandblaster } from "../src";

const PARTICLE_COUNT = 20_000;
const WORKGROUP_SIZE = 64;

const canvas = document.querySelector<HTMLCanvasElement>("#canvas")!;
const status = document.querySelector<HTMLElement>("#status")!;

function fail(message: string): never {
	status.textContent = message;
	status.dataset.state = "error";
	throw new Error(message);
}

if (!navigator.gpu) fail("WebGPU is not available in this browser.");

const adapter = await navigator.gpu.requestAdapter();
if (!adapter) fail("No WebGPU adapter. Try a discrete GPU or a newer browser.");

// timestamp-query is optional: without it the probe simply never attaches.
const timing = adapter.features.has("timestamp-query");
const device = await adapter.requestDevice(
	timing ? { requiredFeatures: ["timestamp-query"] } : {},
);

const context = canvas.getContext("webgpu") as unknown as GPUCanvasContext | null;
if (!context) fail("Could not create a WebGPU canvas context.");

const format = navigator.gpu.getPreferredCanvasFormat();
context.configure({ device, format, alphaMode: "opaque" });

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

const compiled = await engine.compile({ device });
if (compiled.status !== "ok") {
	// The aggregated report names every program that failed and why, instead of
	// stopping at the first broken shader.
	for (const program of compiled.programs) {
		if (program.status === "failed") console.error(program.label, program.errors, program.source);
	}
	const failure = compiled.programs.find((program) => program.status === "failed");
	fail(
		failure?.status === "failed"
			? `${failure.label} failed in the ${failure.phase} phase: ${failure.errors[0]?.message}`
			: "Compilation failed.",
	);
}

const probe = engine.attachSamdoneter({ capacity: 4, label: "frame" });

let previous = performance.now();
let elapsed = 0;
let reading = false;
let timings = probe ? "measuring…" : "timestamp-query unavailable";

function resize(): void {
	const dpr = Math.max(1, window.devicePixelRatio || 1);
	canvas.width = Math.max(1, Math.floor(canvas.clientWidth * dpr));
	canvas.height = Math.max(1, Math.floor(canvas.clientHeight * dpr));
}

function tick(now: number): void {
	const dt = Math.min((now - previous) / 1000, 1 / 30);
	previous = now;
	elapsed += dt;
	resize();

	frame.write({
		dt,
		time: elapsed,
		aspect: canvas.width / canvas.height,
		pointSize: 0.004,
	});

	engine.submit((encoder) => {
		encoder.compute({ label: "simulate" }, (pass) => {
			pass.run(simulate, { items: PARTICLE_COUNT });
		});
		encoder.render({
			label: "draw",
			colorAttachments: [{
				view: context!.getCurrentTexture().createView(),
				clearValue: { r: 0.02, g: 0.02, b: 0.03, a: 1 },
				loadOp: "clear",
				storeOp: "store",
			}],
		}, (pass) => {
			pass.setPipeline(draw);
			pass.draw(6, PARTICLE_COUNT);
		});
	});

	if (probe && !reading) {
		reading = true;
		// read() awaits queue completion, so it runs alongside later frames
		// rather than blocking this one.
		probe.read().then((report) => {
			timings = report.passes
				.map((pass) => `${pass.label} ${(pass.durationNs / 1000).toFixed(0)}µs`)
				.join(" · ") || "no timings yet";
			reading = false;
		});
	}

	status.textContent =
		`${PARTICLE_COUNT.toLocaleString("en-US")} particles · ${(1 / Math.max(dt, 1e-6)).toFixed(0)} fps · ${timings}`;
	requestAnimationFrame(tick);
}

requestAnimationFrame(tick);
