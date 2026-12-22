// What src/host/browser.ts does in a page, for the SDL3 window.
import { host } from "../../native/examples/window.js";
import type { KeyInput } from "../src/view/input.js";
import type { Ui } from "../src/view/index.js";

// The keys that the engine and the demo use, by SDL scancode. The rest have only a character.
const codes: Record<number,string> = {
	4:"KeyA", 23:"KeyT", 40:"Enter", 41:"Escape", 42:"Backspace", 43:"Tab", 44:"Space",
	74:"Home", 76:"Delete", 77:"End",
	79:"ArrowRight", 80:"ArrowLeft", 81:"ArrowDown", 82:"ArrowUp", 88:"NumpadEnter",
};

function keyInput([scancode,mod,repeat,char]: [number,number,number,number]): KeyInput {
	const code = codes[scancode] ?? "";
	return {
		code, key:char ? String.fromCodePoint(char) : code, repeat:repeat > 0,
		shiftKey:(mod & 0x3) > 0, ctrlKey:(mod & 0xc0) > 0, altKey:(mod & 0x300) > 0, metaKey:(mod & 0xc00) > 0,
	};
}

function clipboard(ui: Ui, letter: string) {
	if (letter === "v") {
		host.window_paste();
		ui.text(String(host.window_text()));
	}
	const text = letter === "c" ? ui.copy() : letter === "x" ? ui.cut() : null;
	if (text !== null) host.window_copy(Buffer.from(text+"\0"));
}

/** Passes on an event of the bridge with the values that it wrote. */
export function dispatch(ui: Ui, event: number, data: Float32Array) {
	const [x,y,dx,dy] = data as unknown as [number,number,number,number];
	switch (event) {
		case 2: case 3: case 4: case 5:
			ui.pointer((["move","down","up","cancel"] as const)[event-2]!,{ x,y });
			break;
		case 6: {
			const key = keyInput([x,y,dx,dy]);
			ui.key(key);
			if (ui.editing && key.ctrlKey && !key.altKey) clipboard(ui,key.key.toLowerCase());
			break;
		}
		// SDL counts notches of the wheel, positive away from the user.
		case 7: ui.wheel({ x,y },{ x:40*dx,y:-40*dy }); break;
		case 8: ui.text(String(host.window_text())); break;
		case 9: {
			const text = String(host.window_text());
			// SDL counts code points, and the engine UTF-16 units.
			ui.compose(text,x < 0 ? text.length : Array.from(text).slice(0,x).join("").length);
			break;
		}
	}
	const { editing } = ui;
	host.window_typing(editing && Float32Array.of(editing.caret.x,editing.caret.y,editing.caret.width,editing.caret.height));
	host.window_cursor(ui.cursor === "text");
}
