/**
 * Compute and render sharing one buffer and one command buffer.
 *
 * Every frame: a uniform is written from the CPU, a compute pass integrates a
 * storage buffer of particles, and a render pass draws those same particles by
 * reading the buffer in the vertex stage. Both passes go into a single
 * submission, and a Sandometer probe reports what each of them cost on the GPU.
 *
 * The definitions live in particles.engine.ts, which is also what the artifact
 * report is built from.
 */

import { createParticlesEngine, PARTICLE_COUNT } from "./particles.engine";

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

const { engine, frame, simulate, draw } = createParticlesEngine(format);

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

const probe = engine.attachSandometer({ capacity: 4, label: "frame" });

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
