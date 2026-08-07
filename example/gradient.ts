/**
 * Hello-world: a fullscreen gradient.
 *
 * The smallest complete path through the engine — one scope, one render
 * program, no buffers at all — plus the generated WGSL, printed so you can see
 * exactly what the render slice emitted.
 */

import { scope } from "arktype";
import { wgsl } from "@schema-pop/schema";
import { locations, Sandblaster } from "../src";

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
