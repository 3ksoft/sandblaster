import { draw, host, pipeline, storage, write } from "../../native/examples/window.js";
import { TextEngine } from "../../vector/src/text.js";
import type { FontInfo } from "../../vector/src/font.js";
import { CompiledLayout, type Rect, type Style } from "../src/schema/index.js";
import { initialState, panelBoxes, pointer } from "./panel.js";

const vector = import.meta.dir + "/../../vector/";
const panel = CompiledLayout.assert(await Bun.file(import.meta.dir + "/../dist/panel.json").json());
const state = initialState();
const size = new Float32Array(4);
const mouse = new Float32Array(2);

async function loadFont(path: string) {
	const dir = vector + "public/generated/intel/" + path;
	const info: FontInfo = await Bun.file(dir+"font.json").json();
	const bytes = await Bun.file(dir+"font.bin").arrayBuffer();
	return {
		engine: new TextEngine(info),
		curves: storage(new Float32Array(bytes, 0, info.curveFloats)),
		bands: storage(new Uint32Array(bytes, info.curveFloats * 4)),
	};
}

async function renderer() {
	const rects = await pipeline(import.meta.dir + "/../src/render/rect.wgsl");
	const slug = await pipeline(vector + "src/slug.wgsl");
	const fonts = [await loadFont(""), await loadFont("bold/")];
	const paints = storage(new Float32Array(1));
	const shapes = host.window_buffer(80 * 32, false);
	const viewport = host.window_buffer(16, true);
	// Queue writes precede submission, so each text batch needs its own view and instances.
	const batches = Array.from({ length: 3 }, () => ({
		view: host.window_buffer(32, true), instances: host.window_buffer(32 * 128, false),
	}));

	return function paint() {
		const w = size[0]!, h = size[1]!, pw = size[2]!, ph = size[3]!;
		const boxes = panelBoxes(panel,w,h,(str,sz,max,face) =>
			fonts[face]!.engine.measure(str,sz,max),state);
		const { panel: card, slider, style, label } = boxes;
		const base = style("panel"), title = style("heading"), body = style("gravity");
		const accent = style("slider").background!;
		const track = style("divider").background!;
		const data = new Float32Array(32*20);
		const ints = new Uint32Array(data.buffer);
		let count = 0;
		function rect(r: Rect, s: Style) {
			const offset = count++ * 20;
			data.set([r.x,r.y,r.width,r.height,...(s.radii ?? [0,0,0,0]),0,0,w,h], offset);
			ints[offset+16] = s.background!;
			ints[offset+17] = s.borderColor ?? 0;
			data[offset+18] = s.borderWidth ?? 0;
		}
		function pill(r: Rect, color: number) {
			rect(r, { background: color, radii: [16,16,16,16] });
		}
		rect(card,base);
		rect(boxes.theme,style("theme"));
		const left = slider.x+8, span = slider.width-16, progress = span*state.draft/20;
		const mid = slider.y+slider.height/2;
		pill({ x:left, y:mid-3, width:span, height:6 },track);
		pill({ x:left, y:mid-3, width:progress, height:6 },accent);
		pill({ x:left+progress-8, y:mid-8, width:16, height:16 },accent);
		pill({ x:left+progress-3, y:mid-3, width:6, height:6 },0xffffffff);
		rect(boxes.divider,style("divider"));
		rect(boxes.reset,style("reset"));
		rect(boxes.apply,style("apply"));
		write(shapes,data.subarray(0,count*20));
		write(viewport,size);
		draw(rects,[shapes,viewport],count);

		function textBatch(index: number, face: number, fontSize: number) {
			const font = fonts[face]!;
			const gpu = batches[index]!;
			const glyphs = new Float32Array(128*8);
			const words = new Uint32Array(glyphs.buffer);
			let n = 0;
			return {
				text(key: "heading" | "gravity" | "value" | "reset" | "apply" | "theme" | "low" | "high" | "applied") {
					const r = boxes[key];
					const s = style(key);
					const color = s.textColor!;
					const run = font.engine.layout(label(key),fontSize,r.width-(s.padding?.[1] ?? 0)-(s.padding?.[3] ?? 0));
					const start = r.x + (key === "applied" ? 0 : (r.width-run.width)/2);
					const cy = r.y+r.height/2;
					for (const item of run.items) {
						const { bounds,base } = item.glyph;
						if (!bounds.length) continue;
						const i = n++ * 8;
						glyphs.set([...bounds,(start+item.x-w/2)/fontSize,(h/2-cy+run.height/2-item.y)/fontSize],i);
						words[i+6] = base;
						words[i+7] = color;
					}
				},
				flush() {
					const view = new Float32Array([pw,ph,fontSize*pw/w,0,1,0,fontSize*ph/h,0]);
					new Uint32Array(view.buffer)[3] = font.engine.font.bandCount;
					write(gpu.view,view);
					write(gpu.instances,glyphs.subarray(0,n*8));
					draw(slug,[font.curves,font.bands,gpu.instances,gpu.view,paints],n);
				},
			};
		}
		const heading = textBatch(0,title.font!,title.fontSize!);
		heading.text("heading");
		heading.flush();
		const regular = textBatch(1,0,body.fontSize!);
		for (const id of ["gravity","value","reset","apply"] as const) regular.text(id);
		regular.flush();
		const small = textBatch(2,0,style("low").fontSize!);
		for (const id of ["theme","low","high","applied"] as const) small.text(id);
		small.flush();
		return boxes;
	};
}

async function run(smoke: boolean) {
	if (!host.window_open()) throw Error("Cannot open SDL3 / Dawn window");
	const paint = await renderer();
	let boxes: ReturnType<typeof panelBoxes> | undefined;
	let dirty = true, frames = 0;
	const start = performance.now();
	while (true) {
		if (smoke && performance.now()-start > 5000) throw Error("Window smoke test timed out");
		if (dirty) {
			const result = host.window_begin(size,state.theme ? 0.92 : 0.09);
			if (result < 0) throw Error("Surface acquisition failed");
			if (result > 0) {
				boxes = paint();
				const path = import.meta.dir + "/../dist/panel-" + frames + ".png";
				if (!host.window_present(smoke ? Buffer.from(path+"\0") : null)) throw Error("Presentation failed");
				dirty = false;
				if (smoke) {
					console.log("Presented",...size);
					if (++frames === 2) {
						if (size[0] !== 400 || size[1] !== 400) throw Error("Unexpected size after resize");
						return;
					}
					state.theme = 1;
					if (!host.window_resize(400,400)) throw Error("Resize failed");
					dirty = true;
					continue;
				}
			}
		}
		const event = host.window_event(mouse,dirty ? 32 : 250);
		if (event < 0) {
			if (smoke) throw Error("Window closed during smoke test");
			return;
		}
		if (!event) continue;
		if (event === 6) state.theme = state.theme ? 0 : 1;
		if (boxes && event >= 2 && event <= 5) {
			const { hover, draft } = state;
			pointer(state,boxes,(["move","down","up","cancel"] as const)[event-2]!,{x:mouse[0]!,y:mouse[1]!});
			if (event === 2 && hover === state.hover && draft === state.draft) continue;
		}
		dirty = true;
	}
}

try {
	await run(Bun.argv.includes("--smoke"));
} finally {
	host.window_close();
}
