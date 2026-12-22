import { expect, test } from "bun:test";
import { bakeFont } from "../src/bakeFont";
import { kerning } from "../src/font";
import { TextEngine } from "../src/text";
import { page } from "../src/workloads";

async function load(path: string) {
	const bytes = await Bun.file(new URL("../"+path,import.meta.url)).arrayBuffer();
	return bakeFont(bytes).info;
}

const serif = "node_modules/dejavu-fonts-ttf/ttf/DejaVuSerif";
const font = await load(serif+".ttf");
const engine = new TextEngine(font);

test("GPOS wins over duplicate kern data and pairs never cross lines", () => {
	const a = font.cmap.A!, v = font.cmap.V!;
	expect(kerning(font,a,v)*font.units).toBe(-102);
	const on = engine.layout("AV",font.units);
	const off = engine.layout("AV",font.units,Infinity,false);
	expect(on.width).toBe(off.width-102);
	expect(on.items[1]!.x).toBe(off.items[1]!.x-102);
	const wrapped = engine.layout("AV",font.units,on.width-1);
	expect(wrapped.lines.length).toBe(2);
	expect(wrapped.items[0]!.advance).toBe(off.items[0]!.advance);
	expect(wrapped.items[1]!.x).toBe(0);
});

test("word wrap, empty lines and soft boundary affinity", () => {
	const limit = engine.measure("To",12).width;
	const run = engine.layout("To To\n\n",12,limit);
	expect(run.lines.map(l => l.items.map(c => c.char).join(""))).toEqual(["To ","To","",""]);
	expect(engine.measure("To To\n\n",12,limit)).toEqual({width:limit,height:4*run.lineHeight});
	const end = engine.hitTest(run,100,0);
	const start = engine.hitTest(run,-1,run.lineHeight);
	expect(end).toEqual({offset:3,line:0});
	expect(start).toEqual({offset:3,line:1});
	expect(engine.caretRect(run,end).x).toBe(limit);
	expect(engine.caretRect(run,start).x).toBe(0);
	expect(engine.hitTest(run,0,500)).toEqual({offset:7,line:3});
});

test("spaces at a soft wrap do not widen the line, typed trailing spaces do", () => {
	const word = engine.measure("To",12).width, space = engine.measure(" ",12).width;
	const run = engine.layout("To  To ",12,word+2.5*space);
	expect(run.lines.map(l => [l.start,l.end])).toEqual([[0,4],[4,7]]);
	expect(run.lines[0]!.width).toBeCloseTo(word);
	expect(run.lines[1]!.width).toBeCloseTo(word+space);
});

test("text fits a box of its own width despite rounding", () => {
	const width = engine.measure("Apply",12).width;
	for (let inset=0.1; inset<50; inset+=0.7)
		expect(engine.layout("Apply",12,width+inset+inset-inset-inset).lines).toHaveLength(1);
});

test("caret never splits a decomposed Polish character", () => {
	const run = engine.layout("z\u0301A",16);
	expect(run.items[0]!.id).toBe(font.cmap["ź"]!);
	expect(engine.hitTest(run,run.items[1]!.x,0).offset).toBe(2);
	expect(engine.caretRect(run,{line:0,offset:2}).x).toBe(run.items[1]!.x);
});

test("all real styles have Polish glyphs, distinct geometry and fit the benchmark", async () => {
	const curves = new Set<number>();
	for (const style of ["Regular","Bold","Italic","BoldItalic"]) {
		const proportional = style === "Regular" ? font : await load(serif+"-"+style+".ttf");
		const mono = await load("fonts/intel/IntelOneMono-"+style+".ttf");
		expect(Object.keys(mono.pairs)).toHaveLength(0);
		expect(mono.glyphs[mono.cmap.i!]!.advance).toBe(mono.glyphs[mono.cmap.W!]!.advance);
		expect(Object.keys(proportional.pairs).length).toBeGreaterThan(0);
		for (const face of [proportional,mono]) {
			curves.add(face.curveFloats);
			expect(new TextEngine(face).measure("Zażółć gęślą jaźń.",12).width).toBeGreaterThan(0);
			expect(page(face,6000,12)).toHaveLength(6000);
		}
	}
	expect(curves.size).toBe(8);
});
