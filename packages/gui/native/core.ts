// Entry for scriptc: compiled styles and fonts in, display lists out, one JSON line each.
// It must stay free of runtime imports from ArkType and the style compiler.
import { readFileSync } from "node:fs";
import type { FontInfo } from "../../vector/src/font.js";
import { TextEngine } from "../../vector/src/text.js";
import { List } from "../examples/list.js";
import { initialState, Panel } from "../examples/panel.js";
import { Tuning, tuningState } from "../examples/tuning.js";
import type { TextRun } from "../src/paint/index.js";
import type { Point, StyleSheet } from "../src/schema/index.js";
import { Ui, type PointerAction } from "../src/view/index.js";

const packages = process.argv[2]!;
const read = (path: string) => readFileSync(packages + "/" + path, "utf8");
const font = (path: string) =>
	new TextEngine(JSON.parse(read("vector/public/generated/intel/" + path)) as FontInfo);
const fonts = [font("font.json"), font("bold/font.json")];
const styles = JSON.parse(read("gui/dist/styles.json")) as StyleSheet;

// scriptc does not convert a returned object to a type with fewer nested fields.
function text(source: string, size: number, max: number, face: number): TextRun {
	const { width, height, lines } = fonts[face]!.layout(source, size, max);
	return { width, height, lines: lines.map(line => ({
		width: line.width,
		items: line.items.map(g => ({
			id: g.id, x: g.x, y: g.y, offsetX: g.offsetX, offsetY: g.offsetY, start: g.start, advance: g.advance,
		})),
	})) };
}

function pointAt(ui: Ui, key: string, across: number, down = 0.5): Point {
	const { x, y, width, height } = ui.boxes.find(box => ui.element(box.id)?.key === key)!.rect;
	return { x: x + width * across, y: y + height * down };
}

for (const width of [320, 400, 760.5]) {
	const state = initialState();
	const ui = new Ui({
		view: () => Panel({ state }), styles, text, theme: () => state.theme,
		shortcuts: { KeyT: () => { state.theme = state.theme ? 0 : 1; } },
	});
	const size = { width, height: 500 };
	console.log(JSON.stringify(ui.frame(size)));
	function pointer(action: PointerAction, key: string, across = 0.5) {
		ui.pointer(action, pointAt(ui, key, across));
		console.log(action, key, ui.dirty, JSON.stringify(state), JSON.stringify(ui.frame(size)));
	}
	for (const key of ["theme", "reset"]) {
		pointer("move", key);
		pointer("down", key);
		pointer("up", key);
	}
	pointer("down", "gravity", 0.3);
	pointer("move", "gravity", 3);
	pointer("up", "gravity", 0.7);
	pointer("down", "apply");
	pointer("up", "apply");
	pointer("cancel", "apply");
	function press(code: string, key = code) {
		const modifiers = { shiftKey: code === "Tab", ctrlKey: false, altKey: false, metaKey: false };
		const taken = ui.key({ code, key, repeat: false, ...modifiers });
		if (key.length === 1) ui.text(key);
		console.log(code, taken, JSON.stringify(state), JSON.stringify(ui.frame(size)));
	}
	for (const code of ["ArrowUp", "ArrowLeft", "ArrowUp", "ArrowUp", "Space", "ArrowUp", "ArrowUp", "Tab", "KeyT"]) press(code);
	// The arrows have reached the number field. "€" is not in the font, and the long number scrolls.
	for (const key of "1€2,3456789012") press("Digit", key);
	for (const code of ["ArrowLeft", "Home", "Delete", "Enter"]) press(code);
	pointer("down", "number", 0.3);
	pointer("move", "number", 0.9);
	pointer("up", "number", 0.9);
	for (const key of ["x", "Escape", "7"]) press(key);
	pointer("down", "apply");
	pointer("up", "apply");
	pointer("down", "number", 0.2);
	pointer("up", "number", 0.2);
	for (const key of ["5", "Tab"]) press(key);
	pointer("down", "solver");
	pointer("up", "solver");
	for (const key of ["ArrowDown", "Enter", "Enter"]) press(key);
	pointer("move", "Euler");
	// This press only closes the list.
	pointer("down", "theme");
	pointer("up", "theme");
}

{
	const state = tuningState();
	const ui = new Ui({ view: () => Tuning({ state }), styles, text, input: "overlay" });
	const size = { width: 640, height: 360 };
	const show = (what: string) => console.log(what, JSON.stringify(state), JSON.stringify(ui.frame(size)));
	const key = (code: string, name = code) =>
		ui.key({ code, key: name, repeat: false, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false });
	ui.frame(size);
	function click(name: string, across = 0.5, down = 0.5) {
		const at = pointAt(ui, name, across, down);
		ui.pointer("move", at);
		console.log(ui.tick(0), ui.tick(200), ui.tick(600));
		show("hover " + name);
		for (const action of ["down", "up"] as const) ui.pointer(action, at);
		show("click " + name);
	}
	click("paused control");
	click("gravity control", 0.8);
	// The header is at the top of an open section.
	click("world", 0.5, 0.05);
	click("camera");
	click("filter");
	for (const letter of "jump") {
		key("Letter", letter);
		ui.text(letter);
	}
	show("filter " + ui.cursor);
	ui.compose("´", 0);
	show("compose " + JSON.stringify(ui.editing));
	ui.text("ź€");
	key("Home");
	console.log(ui.copy(), ui.cut());
	ui.key({ code: "End", key: "End", repeat: false, shiftKey: true, ctrlKey: false, altKey: false, metaKey: false });
	console.log(ui.cut());
	show("cut");
	ui.text("jump");
	for (let i = 0; i < 2; i++) {
		key("Escape");
		show("Escape");
	}
	ui.wheel(pointAt(ui, "settings", 0.5), { x: 0, y: 40 });
	show("wheel");
}

const list = new Ui({ view: () => List(), styles, text });
const size = { width: 700, height: 300 };
list.frame(size);
for (const y of [0, 33.3, 1000]) {
	list.wheel(pointAt(list, "list", 0.5), { x: 0, y });
	console.log(JSON.stringify(list.frame(size)));
}
