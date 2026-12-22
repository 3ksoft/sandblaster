import { expect, test } from "bun:test";
import {
	Clip, Color, DisplayList, LayoutBox, LayoutTree, Rect, StyleTable,
} from "../src/index.js";

const rect: Rect = { x: -2.5, y: 0, width: 120, height: 24 };
const clip: Clip = { rect, radii: [4, 4, 0, 0] };

test("logical geometry permits negative positions but rejects invalid extents", () => {
	expect(Rect.allows(rect)).toBe(true);
	expect(Rect.allows({ ...rect, width: -1 })).toBe(false);
	expect(Rect.allows({ ...rect, y: Infinity })).toBe(false);
	expect(Clip.allows({ rect, radii: [1, 2, 3] })).toBe(false);
	expect(LayoutBox.allows({
		id: 0, rect, clip, contentClip: clip, contentSize: { width: 220, height: 24 }, scroll: { x: 10, y: 0 },
	})).toBe(true);
});

test("style variants allow sparse overrides and reject unknown keys and invalid limits", () => {
	const styles: StyleTable = [{
		base: { width: "full", direction: "column", padding: [4, 8, 4, 8], gap: 2 },
		hover: { background: 0xffffffff },
		disabled: { opacity: 0.5 },
	}];
	expect(StyleTable.allows(styles)).toBe(true);
	for (const invalid of [{ margin: 8 }, { minWidth: 5, maxWidth: 4 }, { opacity: 1.1 }, { width: "50%" }]) {
		expect(StyleTable.allows([{ base: {}, focus: invalid }])).toBe(false);
	}
	for (const invalid of [-1, 0.5, 0x100000000]) expect(Color.allows(invalid)).toBe(false);
});

test("tree validation checks stable IDs, structure and style references", () => {
	const leaf = { id: 8, style: 0, kind: "text", text: "Żółć" } as const;
	const root = { id: 17, style: 0, kind: "box", children: [8] } as const;
	const tree: LayoutTree = { root: 17, styles: [{ base: {} }], nodes: [leaf, { ...root, children: [8] }] };
	expect(LayoutTree.allows(tree)).toBe(true);
	for (const children of [[17], [8, 8], [123], []]) {
		expect(LayoutTree.allows({ ...tree, nodes: [leaf, { ...root, children }] })).toBe(false);
	}
	expect(LayoutTree.allows({ ...tree, nodes: [root, leaf, leaf] })).toBe(false);
	expect(LayoutTree.allows({ ...tree, styles: [] })).toBe(false);
});

test("the display list preserves command order and rejects missing clips and mixed payloads", () => {
	const list: DisplayList = [
		{ kind: "rect", clip, rect, fill: 0x112233ff, radii: [1, 2, 3, 4] },
		{ kind: "text", clip, style: { font: 1, size: 12, color: 0xff }, glyphs: [{ glyph: 5, x: 1.5, y: 12 }] },
		{ kind: "image", clip, rect, opacity: 1, image: 2 },
		{ kind: "shader", clip, rect, opacity: 0.5, slot: 1 },
	];
	const result = DisplayList.assert(list);
	expect(result.map(cmd => cmd.kind)).toEqual(["rect", "text", "image", "shader"]);
	const text = result[1]!;
	if (text.kind !== "text") throw Error("Expected text");
	expect(text.glyphs[0]!.x).toBe(1.5);
	expect(DisplayList.allows([{ kind: "image", image: 2, opacity: 1, rect }])).toBe(false);
	expect(DisplayList.allows([{ ...text, image: 2 }])).toBe(false);
	expect(DisplayList.allows([{ ...text, glyphs: [{ glyph: 0.1, x: 0, y: 0 }] }])).toBe(false);
});
