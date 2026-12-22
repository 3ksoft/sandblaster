import { draw, host, pipeline, storage, write } from "../../native/examples/window.js";
import { TextEngine } from "../../vector/src/text.js";
import type { FontInfo } from "../../vector/src/font.js";
import { CompiledLayout, type DisplayList, type DrawRect, type DrawText } from "../src/schema/index.js";
import { initialState, panelBoxes, panelCommands, pointer } from "./panel.js";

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

// Queue writes precede submission, so batches of one frame cannot share buffers.
// Each pool hands out buffers in order and starts over on the next frame.
function bufferPool(bytes: number, uniform: boolean) {
	const buffers: number[] = [];
	let used = 0;
	return {
		reset() { used = 0; },
		next: () => buffers[used++] ??= host.window_buffer(bytes, uniform),
	};
}

const rectFloats = 20, glyphFloats = 8, maxRects = 64, maxGlyphs = 256;

async function renderer() {
	const rects = await pipeline(import.meta.dir + "/../src/render/rect.wgsl");
	const slug = await pipeline(vector + "src/slug.wgsl");
	const fonts = [await loadFont(""), await loadFont("bold/")];
	const paints = storage(new Float32Array(1));
	const viewport = host.window_buffer(16, true);
	const shapes = bufferPool(maxRects*rectFloats*4, false);
	const instances = bufferPool(maxGlyphs*glyphFloats*4, false);
	const views = bufferPool(32, true);

	function drawRects(batch: DrawRect[]) {
		const data = new Float32Array(batch.length*rectFloats);
		const words = new Uint32Array(data.buffer);
		batch.forEach(({ rect:r, radii, clip, fill, border },i) => {
			const c = clip.rect, offset = i*rectFloats;
			data.set([r.x,r.y,r.width,r.height,...radii,c.x,c.y,c.width,c.height,...clip.radii],offset);
			words[offset+16] = fill;
			words[offset+17] = border?.color ?? 0;
			data[offset+18] = border?.width ?? 0;
		});
		const buffer = shapes.next();
		write(buffer,data);
		draw(rects,[buffer,viewport],batch.length);
	}

	// The Slug shader takes one font and size per draw and does not clip yet.
	function drawText(batch: DrawText[]) {
		const [w,h,pw,ph] = size as unknown as [number,number,number,number];
		const { font:face, size:em } = batch[0]!.style;
		const font = fonts[face]!;
		const list = batch.flatMap(run => run.glyphs.map(g => ({
			...g, ...font.engine.font.glyphs[g.glyph]!, color:run.style.color,
		}))).filter(g => g.bounds.length);
		for (let first=0; first<list.length; first+=maxGlyphs) {
			const part = list.slice(first,first+maxGlyphs);
			const data = new Float32Array(part.length*glyphFloats);
			const words = new Uint32Array(data.buffer);
			part.forEach((g,i) => {
				const offset = i*glyphFloats;
				data.set([...g.bounds,(g.x-w/2)/em,(h/2-g.y)/em],offset);
				words[offset+6] = g.base;
				words[offset+7] = g.color;
			});
			const params = new Float32Array([pw,ph,em*pw/w,0,1,0,em*ph/h,0]);
			new Uint32Array(params.buffer)[3] = font.engine.font.bandCount;
			const view = views.next(), buffer = instances.next();
			write(view,params);
			write(buffer,data);
			draw(slug,[font.curves,font.bands,buffer,view,paints],part.length);
		}
	}

	// Adjacent commands share a draw while the pipeline and its bindings allow it.
	function replay(list: DisplayList) {
		for (const pool of [shapes,instances,views]) pool.reset();
		write(viewport,size);
		for (let i=0; i<list.length;) {
			const first = list[i]!;
			if (first.kind === "rect") {
				const batch: DrawRect[] = [];
				for (let c = list[i]; c?.kind === "rect" && batch.length < maxRects; c = list[++i]) batch.push(c);
				drawRects(batch);
			} else if (first.kind === "text") {
				const { font,size:em } = first.style;
				const batch: DrawText[] = [];
				for (let c = list[i]; c?.kind === "text" && c.style.font === font && c.style.size === em; c = list[++i])
					batch.push(c);
				drawText(batch);
			} else throw Error("The demo has no renderer for "+first.kind);
		}
	}

	return function render() {
		const boxes = panelBoxes(panel,size[0]!,size[1]!,(str,em,max,face) =>
			fonts[face]!.engine.measure(str,em,max),state);
		replay(panelCommands(boxes,(str,em,max,face) => fonts[face]!.engine.layout(str,em,max),state));
		return boxes;
	};
}

async function run(smoke: boolean) {
	if (!host.window_open()) throw Error("Cannot open SDL3 / Dawn window");
	const render = await renderer();
	let boxes: ReturnType<typeof panelBoxes> | undefined;
	let dirty = true, frames = 0;
	const start = performance.now();
	while (true) {
		if (smoke && performance.now()-start > 5000) throw Error("Window smoke test timed out");
		if (dirty) {
			const result = host.window_begin(size,state.theme ? 0.92 : 0.09);
			if (result < 0) throw Error("Surface acquisition failed");
			if (result > 0) {
				boxes = render();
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
