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

const canvas = document.querySelector<HTMLCanvasElement>("#webgpu-canvas");
const status = document.querySelector<HTMLElement>("#status");

if (!canvas) throw new Error("Missing #webgpu-canvas element.");
if (!navigator.gpu) throw new Error("WebGPU is not available in this browser.");

const adapter = await navigator.gpu.requestAdapter();
if (!adapter) throw new Error("Could not acquire a WebGPU adapter.");

const device = await adapter.requestDevice();
const context = canvas.getContext("webgpu");
if (!context) throw new Error("Could not create a WebGPU canvas context.");

const format = navigator.gpu.getPreferredCanvasFormat();
context.configure({
	device,
	format,
	alphaMode: "opaque",
});

const $ = scope({
	...wgsl.import(),
	location0_vec2f,
	location0_vec4f,
});

const engine = Sandblaster.create($);

const vertexParams = engine.type({
	vertexIndex: "vertex_index",
});

const vertexReturns = engine.type({
	position: "builtin_position",
	uv: "location0_vec2f",
});

const fragmentParams = engine.type({
	uv: "location0_vec2f",
});

const fragmentReturns = engine.type({
	color: "location0_vec4f",
});

const fullscreen = engine.render({
	label: "canvas-fullscreen",
	vertex: {
		params: vertexParams,
		returns: vertexReturns,
		code: /* wgsl */ `
let x = f32((vertexIndex << 1u) & 2u);
let y = f32(vertexIndex & 2u);

out.uv = vec2f(x, y);
out.position = vec4f(
	x * 2.0 - 1.0,
	1.0 - y * 2.0,
	0.0,
	1.0
);`,
	},
	fragment: {
		params: fragmentParams,
		returns: fragmentReturns,
		code: /* wgsl */ `
out.color = vec4f(uv.x, uv.y, 0.35 + uv.x * 0.35, 1.0);`,
		targets: [{ format }],
	},
	primitive: {
		topology: "triangle-list",
	},
});

await engine.compile({ device });

function resizeCanvas(): boolean {
	const dpr = Math.max(1, window.devicePixelRatio || 1);
	const width = Math.max(1, Math.floor(canvas.clientWidth * dpr));
	const height = Math.max(1, Math.floor(canvas.clientHeight * dpr));

	if (canvas.width === width && canvas.height === height) return false;
	canvas.width = width;
	canvas.height = height;
	return true;
}

function render(): void {
	resizeCanvas();

	engine.submit((encoder) => {
		encoder.render({
			label: "canvas-pass",
			colorAttachments: [{
				view: context.getCurrentTexture().createView(),
				clearValue: { r: 0.02, g: 0.02, b: 0.025, a: 1 },
				loadOp: "clear",
				storeOp: "store",
			}],
		}, (pass) => {
			pass.setPipeline(fullscreen);
			pass.draw(3);
		});
	});
}

window.addEventListener("resize", render);
render();

if (status) {
	status.textContent = `${format} · ${canvas.width}×${canvas.height}`;
}

console.log(fullscreen.source);
