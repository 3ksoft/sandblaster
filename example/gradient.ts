/**
 * Hello-world: a fullscreen gradient.
 *
 * The smallest complete path through the engine — one scope, one render
 * program, no buffers at all — plus the generated WGSL, printed so you can see
 * exactly what the render slice emitted. The definitions themselves live in
 * gradient.engine.ts, which is also what the artifact report is built from.
 */

import { createGradientEngine } from "./gradient.engine";

const canvas = document.querySelector<HTMLCanvasElement>("#canvas")!;
const status = document.querySelector<HTMLElement>("#status")!;
const listing = document.querySelector<HTMLElement>("#wgsl")!;

function fail(message: string): never {
	status.textContent = message;
	status.dataset.state = "error";
	throw new Error(message);
}

if (!navigator.gpu) fail("WebGPU is not available in this browser.");

const adapter = await navigator.gpu.requestAdapter();
if (!adapter) fail("No WebGPU adapter. Try a discrete GPU or a newer browser.");

const device = await adapter.requestDevice();
const context = canvas.getContext("webgpu") as unknown as GPUCanvasContext | null;
if (!context) fail("Could not create a WebGPU canvas context.");

const format = navigator.gpu.getPreferredCanvasFormat();
context.configure({ device, format, alphaMode: "opaque" });

const { engine, gradient } = createGradientEngine(format);

const compiled = await engine.compile({ device });
if (compiled.status !== "ok") {
	const failure = compiled.programs.find((program) => program.status === "failed");
	fail(
		failure?.status === "failed"
			? `${failure.label} failed in the ${failure.phase} phase: ${failure.errors[0]?.message}`
			: "Compilation failed.",
	);
}

listing.textContent = gradient.source;

function draw(): void {
	const dpr = Math.max(1, window.devicePixelRatio || 1);
	canvas.width = Math.max(1, Math.floor(canvas.clientWidth * dpr));
	canvas.height = Math.max(1, Math.floor(canvas.clientHeight * dpr));

	engine.submit((encoder) => {
		encoder.render({
			label: "gradient-pass",
			colorAttachments: [{
				view: context!.getCurrentTexture().createView(),
				clearValue: { r: 0, g: 0, b: 0, a: 1 },
				loadOp: "clear",
				storeOp: "store",
			}],
		}, (pass) => {
			pass.setPipeline(gradient);
			pass.draw(3);
		});
	});

	status.textContent = `${format} · ${canvas.width}×${canvas.height} · compiled in ${compiled.elapsedMs.toFixed(1)} ms`;
}

window.addEventListener("resize", draw);
draw();
