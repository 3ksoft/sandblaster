import { draw, host, pipeline, storage, write } from "../../native/examples/window.js";
import { TextEngine } from "../../vector/src/text.js";
import type { FontInfo } from "../../vector/src/font.js";
import { encode } from "../src/render/encode.js";
import { packFonts } from "../src/render/fonts.js";
import { rectShader, textShader } from "../src/render/shaders.generated.js";
import type { DisplayList } from "../src/schema/index.js";
import { Ui } from "../src/view/index.js";
import type { KeyInput } from "../src/view/input.js";
import { initialState, Panel } from "./panel.js";
import { styles } from "./styles.js";
import { Tuning, tuningState } from "./tuning.js";

const state = initialState(), tuning = tuningState();
const all = Bun.argv.includes("--tuning");
const size = new Float32Array(4);
const input = new Float32Array(4);
let open = true;

// The keys this demo uses, by SDL scancode. Characters come from the keyboard layout.
const codes: Record<number,string> = {
	4:"KeyA", 23:"KeyT", 40:"Enter", 41:"Escape", 42:"Backspace", 43:"Tab", 44:"Space",
	74:"Home", 76:"Delete", 77:"End",
	79:"ArrowRight", 80:"ArrowLeft", 81:"ArrowDown", 82:"ArrowUp", 88:"NumpadEnter",
};
function keyInput(): KeyInput {
	const [scancode,mod,repeat,char] = input as unknown as [number,number,number,number];
	const code = codes[scancode] ?? "";
	return {
		code, key:char ? String.fromCodePoint(char) : code, repeat:repeat > 0,
		shiftKey:(mod & 0x3) > 0, ctrlKey:(mod & 0xc0) > 0, altKey:(mod & 0x300) > 0, metaKey:(mod & 0xc00) > 0,
	};
}
function toggleTheme() {
	state.theme = state.theme ? 0 : 1;
}

async function loadFont(path: string) {
	const dir = import.meta.dir + "/../../vector/public/generated/intel/" + path;
	const info: FontInfo = await Bun.file(dir+"font.json").json();
	return { info, data: await Bun.file(dir+"font.bin").arrayBuffer(), engine: new TextEngine(info) };
}

// The bridge exposes just enough of Dawn to draw encoded frames. The browser
// does the same through src/render/webgpu.ts.
async function renderer() {
	const rects = pipeline(rectShader), text = pipeline(textShader);
	const fonts = [await loadFont(""), await loadFont("bold/")];
	const packed = packFonts(fonts);
	const curves = storage(packed.curves), bands = storage(packed.bands);
	const table = storage(new Uint32Array(packed.table));
	const viewport = host.window_buffer(16, true);
	const shapes = host.window_buffer(1 << 16, false), glyphs = host.window_buffer(1 << 18, false);

	function replay(list: DisplayList) {
		const frame = encode(list,packed.slots);
		write(viewport,size);
		if (frame.rects.length) write(shapes,frame.rects);
		if (frame.glyphs.length) write(glyphs,frame.glyphs);
		for (const d of frame.draws) {
			if (d.kind === "surface") throw Error("The demo has no renderer for "+d.command.kind);
			if (d.kind === "rect") draw(rects,[shapes,viewport],d.count,d.first);
			else draw(text,[curves,bands,table,glyphs,viewport],d.count,d.first);
		}
	}

	const ui = new Ui({
		view: () => all ? Tuning({ state:tuning }) : Panel({ state }),
		styles,
		text: (str,em,max,face) => fonts[face]!.engine.layout(str,em,max),
		theme: () => state.theme,
		shortcuts: { KeyT:toggleTheme, Escape:() => { open = false; } },
	});
	return { ui, render: () => replay(ui.frame({ width:size[0]!,height:size[1]! })) };
}

async function run(smoke: boolean) {
	if (!host.window_open()) throw Error("Cannot open SDL3 / Dawn window");
	const { ui,render } = await renderer();
	let dirty = true, frames = 0;
	const start = performance.now();
	while (open) {
		if (smoke && performance.now()-start > 5000) throw Error("Window smoke test timed out");
		if (dirty) {
			const result = host.window_begin(size,state.theme ? 0.92 : 0.09);
			if (result < 0) throw Error("Surface acquisition failed");
			if (result > 0) {
				render();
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
					ui.update();
					if (!host.window_resize(400,400)) throw Error("Resize failed");
					dirty = true;
					continue;
				}
			}
		}
		const wait = Math.ceil(ui.tick(performance.now()) ?? 250);
		dirty ||= ui.dirty;
		const event = host.window_event(input,dirty ? 32 : Math.min(wait,250));
		if (event < 0) {
			if (smoke) throw Error("Window closed during smoke test");
			return;
		}
		if (!event) continue;
		if (event === 1) {
			dirty = true;
			continue;
		}
		if (event === 6) ui.key(keyInput());
		// SDL counts notches of the wheel, positive away from the user.
		else if (event === 7) ui.wheel({ x:input[0]!,y:input[1]! },{ x:40*input[2]!,y:-40*input[3]! });
		else ui.pointer((["move","down","up","cancel"] as const)[event-2]!,{ x:input[0]!,y:input[1]! });
		dirty ||= ui.dirty;
	}
}

try {
	await run(Bun.argv.includes("--smoke"));
} finally {
	host.window_close();
}
