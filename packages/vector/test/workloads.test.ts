import { expect, test } from "bun:test";
import { grid, height, page, summarize, textCases, width } from "../src/workloads";

test("timing statistics keep quantized samples and use nearest-rank p95", () => {
	const ns = Array.from({length: 60},(_,i) => 1000*i).reverse();
	expect(summarize(ns)).toEqual({ medianUs: 29.5, p95Us: 56, meanUs: 29.5, zeroSamples: 1 });
	expect(ns[0]).toBe(59000);
	expect(() => summarize([])).toThrow();
});

test("page workloads count visible glyphs and fit the attachment", () => {
	const glyph = { bounds: [0,-0.2,0.5,0.8], base: 0, advance: 0.55 };
	const glyphs = { 1:glyph, 2:{...glyph,bounds:[]} };
	const cmap = new Proxy({}, { get: (_,key) => key === " " ? 2 : 1 });
	for (const [count,size] of textCases) {
		const shapes = page({ glyphs,cmap,pairs:{},units:1000,ascent:0.8,descent:-0.2,lineGap:0,capHeight:0.7,curveFloats:0,bandCount:8 },count,size);
		expect(shapes.length).toBe(count);
		expect(shapes.every(s => s.bounds.length && Math.abs(s.x*size) < width/2 && Math.abs(s.y*size) < height/2)).toBe(true);
	}
});

test("each icon preserves the layer order and gets a separate position", () => {
	const layer = { bounds: [-0.5,-0.5,0.5,0.5], base: 0, advance: 0, color: 0, evenOdd: false };
	const sample = { name:"sample", feature:"", url:"", curves:2, layers:[layer,{...layer,base:1}] };
	const shapes = grid({ samples:[sample], bandCount:8, curveFloats:0 },"sample",256,32);
	expect(shapes.length).toBe(512);
	expect(new Set(shapes.map(s => s.x+","+s.y)).size).toBe(256);
	expect(shapes.every((s,i) => s.base === i%2)).toBe(true);
});
