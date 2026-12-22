// Entry for scriptc: compiled layouts and fonts in, display lists out, one JSON line each.
// It must stay free of runtime imports from ArkType and the style compiler.
import { readFileSync } from "node:fs";
import type { FontInfo } from "../../vector/src/font.js";
import { TextEngine } from "../../vector/src/text.js";
import { computeLayout } from "../src/layout/index.js";
import { paint, type TextRun } from "../src/paint/index.js";
import type { CompiledLayout, LayoutOptions } from "../src/schema/index.js";

const packages = process.argv[2]!;
const read = (path: string) => readFileSync(packages + "/" + path, "utf8");
const font = (path: string) =>
	new TextEngine(JSON.parse(read("vector/public/generated/intel/" + path)) as FontInfo);
const fonts = [font("font.json"), font("bold/font.json")];

// scriptc does not convert a returned object to a type with fewer nested fields.
function run(text: string, size: number, max: number, face: number): TextRun {
	const { width, height, lines } = fonts[face]!.layout(text, size, max);
	return { width, height, lines: lines.map(line => ({
		width: line.width,
		items: line.items.map(g => ({ id: g.id, x: g.x, y: g.y, offsetX: g.offsetX, offsetY: g.offsetY })),
	})) };
}

function print(tree: CompiledLayout, width: number, height: number, options: LayoutOptions) {
	const boxes = computeLayout(tree, { width, height },
		(text, size, max, face) => fonts[face]!.measure(text, size, max), options);
	console.log(JSON.stringify(paint(tree, boxes, run, options)));
}

const panel = JSON.parse(read("gui/dist/panel.json")) as CompiledLayout;
for (const width of [320, 400, 760.5]) {
	for (const theme of [0, 1]) {
		for (const hover of [false, true])
			print(panel, width, 500, { theme, states: { "17": { hover, active: false } } });
	}
}
const list = JSON.parse(read("gui/dist/list.json")) as CompiledLayout;
for (const y of [0, 33.3, 1000]) print(list, 700, 300, { scroll: { "12": { x: 0, y } } });
