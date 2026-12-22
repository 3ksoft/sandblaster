// The panel from the SDL3 demo in a browser. ?scene=list shows clipping and stacking.
import { TextEngine } from "../../vector/src/text.js";
import type { FontInfo } from "../../vector/src/font.js";
import type { LayoutText } from "../src/paint/index.js";
import { createGuiRenderer } from "../src/render/webgpu.js";
import type { DisplayList } from "../src/schema/index.js";
import { listId, listScreen } from "./list.js";
import { initialState, panelBoxes, panelCommands, pointer } from "./panel.js";
import { panelData } from "./styles.js";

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
const layoutText: LayoutText = (text,size,max,font) => fonts[font]!.engine.layout(text,size,max);
const gui = await createGuiRenderer(device,{ format,fonts });

const isList = new URLSearchParams(location.search).get("scene") === "list";
const state = initialState();
let boxes: ReturnType<typeof panelBoxes>;
let scroll = 50, draws = 0, queued = false;

function draw() {
	queued = false;
	const width = canvas.clientWidth, height = canvas.clientHeight;
	canvas.width = Math.round(width*devicePixelRatio);
	canvas.height = Math.round(height*devicePixelRatio);
	let list: DisplayList;
	if (isList) {
		const screen = listScreen(width,height,layoutText,scroll);
		scroll = screen.boxes.find(box => box.id === listId)!.scroll.y;
		list = screen.commands;
	} else {
		boxes = panelBoxes(panelData,width,height,layoutText,state);
		list = panelCommands(boxes,layoutText,state);
	}
	const encoder = device.createCommandEncoder();
	const gray = !isList && state.theme ? 0.92 : 0.09;
	const pass = encoder.beginRenderPass({ colorAttachments:[{
		view:context.getCurrentTexture().createView(), loadOp:"clear", storeOp:"store",
		clearValue:[gray,gray,gray+0.02,1],
	}] });
	draws = gui.render(pass,list,{ width,height,pixelWidth:canvas.width,pixelHeight:canvas.height });
	pass.end();
	device.queue.submit([encoder.finish()]);
}
function redraw() {
	if (!queued) requestAnimationFrame(draw);
	queued = true;
}

for (const [name,event] of [["pointermove","move"],["pointerdown","down"],["pointerup","up"],["pointercancel","cancel"]] as const) {
	canvas.addEventListener(name,e => {
		if (isList) return;
		if (event === "down") canvas.setPointerCapture(e.pointerId);
		pointer(state,boxes,event,{ x:e.offsetX,y:e.offsetY });
		redraw();
	});
}
canvas.addEventListener("wheel",e => { scroll += e.deltaY; redraw(); },{ passive:true });
new ResizeObserver(redraw).observe(canvas);
draw();
// tools/frames.ts captures in its own animation frame, so it asks for a repaint.
Object.assign(window,{ gui:{ draw, state, get draws() { return draws; } } });
