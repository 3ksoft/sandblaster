// The panel from the SDL3 demo in a browser. ?scene=tuning shows all the controls,
// ?scene=list clipping and stacking. ?input=overlay leaves the keyboard to the page, as over a game.
import { TextEngine } from "../../vector/src/text.js";
import type { FontInfo } from "../../vector/src/font.js";
import { attach } from "../src/host/browser.js";
import { createGuiRenderer } from "../src/render/webgpu.js";
import { Ui } from "../src/view/index.js";
import { List } from "./list.js";
import { initialState, Panel } from "./panel.js";
import { styles } from "./styles.js";
import { Tuning, tuningState } from "./tuning.js";

const canvas = document.querySelector("canvas")!;
const adapter = await navigator.gpu?.requestAdapter();
if (!adapter) throw Error("WebGPU unavailable");
const device = await adapter.requestDevice();
device.addEventListener("uncapturederror",event => console.error((event as GPUUncapturedErrorEvent).error.message));
const context = canvas.getContext("webgpu") as unknown as GPUCanvasContext;
const format = navigator.gpu.getPreferredCanvasFormat();
context.configure({ device,format,alphaMode:"opaque" });

const urls = [
	[new URL("../../vector/public/generated/intel/font.json",import.meta.url), new URL("../../vector/public/generated/intel/font.bin",import.meta.url)],
	[new URL("../../vector/public/generated/intel/bold/font.json",import.meta.url), new URL("../../vector/public/generated/intel/bold/font.bin",import.meta.url)],
] as const;
const fonts = await Promise.all(urls.map(async ([json,bin]) => {
	const info: FontInfo = await (await fetch(json)).json();
	return { info, data:await (await fetch(bin)).arrayBuffer(), engine:new TextEngine(info) };
}));
const renderer = await createGuiRenderer(device,{ format,fonts });

const query = new URLSearchParams(location.search);
const scene = query.get("scene");
const state = initialState(), tuning = tuningState();
const ui = new Ui({
	view: () => scene === "list" ? List() : scene === "tuning" ? Tuning({ state:tuning }) : Panel({ state }),
	styles,
	text: (text,size,max,font) => fonts[font]!.engine.layout(text,size,max),
	theme: () => state.theme,
	input: query.get("input") === "overlay" ? "overlay" : "modal",
	shortcuts: { KeyT:() => { state.theme = state.theme ? 0 : 1; } },
});

function draw() {
	const width = canvas.clientWidth, height = canvas.clientHeight;
	canvas.width = Math.round(width*devicePixelRatio);
	canvas.height = Math.round(height*devicePixelRatio);
	const list = ui.frame({ width,height });
	const encoder = device.createCommandEncoder();
	const gray = state.theme ? 0.92 : 0.09;
	const pass = encoder.beginRenderPass({ colorAttachments:[{
		view:context.getCurrentTexture().createView(), loadOp:"clear", storeOp:"store",
		clearValue:[gray,gray,gray+0.02,1],
	}] });
	renderer.render(pass,list,{ width,height,pixelWidth:canvas.width,pixelHeight:canvas.height });
	pass.end();
	device.queue.submit([encoder.finish()]);
}

draw();
new ResizeObserver(draw).observe(canvas);
const host = attach(ui,canvas,{ redraw:draw });
// For tools/frames.ts, which captures in its own animation frame and so asks for a repaint.
Object.assign(window,{ gui:{ draw, host, state, tuning, ui } });
