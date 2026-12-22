import { expect, test } from "bun:test";
import { Compiler, contours } from "../src/compiler";
import { snapScale } from "../src/font";
import { layout } from "../src/text";

test("cap height rounds in device pixels, with independent horizontal scaling", () => {
	const cap = 1493/2048;
	expect(snapScale(12,cap,"none")).toEqual({ x:12, y:12 });
	expect(snapScale(12,cap,"vertical")).toEqual({ x:12, y:9/cap });
	expect(snapScale(12,cap,"uniform")).toEqual({ x:9/cap, y:9/cap });
	expect(snapScale(24,cap,"vertical")).toEqual({ x:24, y:17/cap });
});

test("close the contour, encode lines with doubled endpoints and normalize to em", () => {
	const path = contours([
		{ type: "M", x: 0, y: 0 },
		{ type: "L", x: 10, y: 0 },
		{ type: "Q", x1: 10, y1: 5, x: 0, y: 10 },
		{ type: "Z" },
	], 10);
	expect(path).toEqual([
		[[0,0],[1,0],[1,0]],
		[[1,0],[1,0.5],[0,1]],
		[[0,1],[0,0],[0,0]],
	]);
});

test("band lists skip parallel edges, start at the far edge and use global offsets", () => {
	const c = new Compiler();
	const square = contours([
		{ type: "M", x: 0, y: 0 },
		{ type: "L", x: 1, y: 0 },
		{ type: "L", x: 1, y: 1 },
		{ type: "L", x: 0, y: 1 },
		{ type: "Z" },
	], 1);
	c.append(square, 1);
	const g = c.append(square, 1);
	expect(g.bounds).toEqual([0,0,1,1]);
	for (let i = 0; i < 2 * c.bandCount; i++) {
		const header = g.base + 2 * i;
		const start = c.bands[header]!;
		expect(c.bands[header + 1]).toBe(2);
		expect(c.bands.slice(start, start + 2)).toEqual(i < c.bandCount ? [5,7] : [6,4]);
	}
});

test("empty glyphs advance the pen and Polish combining accents normalize", () => {
	const glyph = { advance: 1, bounds: [], base: 0 };
	const font = { glyphs: { 1:glyph,2:glyph },cmap:{" ":1,"ź":2},pairs:{},units:1000,
		ascent:0.8,descent:-0.2,lineGap:0,capHeight:0.7,bandCount:8,curveFloats:0 };
	const run = layout(font, " z\u0301");
	expect(run.width).toBe(2);
	expect(run.items[1]?.x).toBe(1);
	expect(() => layout(font, "☃")).toThrow("Unsupported character");
});
