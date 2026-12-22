import { expect, test } from "bun:test";
import { compileStyles } from "../src/compiler/index.js";
import { computeLayout } from "../src/layout/index.js";
import { paint, type LayoutText } from "../src/paint/index.js";
import { CompiledLayout, DisplayList, LayoutOptions, type LayoutNode } from "../src/schema/index.js";

// Monospaced text: advance and line height equal the size, baseline at 0.75.
// Glyph IDs are char codes. Lines break at "|" (soft) and "\n" (hard).
const text: LayoutText = (source,size) => {
	const lines = source.split(/[|\n]/).map((line,row) => ({
		width:line.length*size,
		items:Array.from(line,(char,i) => ({
			id:char.charCodeAt(0), x:i*size, y:(row+0.75)*size, offsetX:0, offsetY:0, start:i, advance:size,
		})),
	}));
	return { width:Math.max(...lines.map(l => l.width)), height:lines.length*size, lines };
};

type Content = number[] | string | { image: number } | { slot: number };
function commands(classes: string[], content: Content[], options: LayoutOptions = {}) {
	const compiled = compileStyles(classes);
	const nodes = content.map((item,id): LayoutNode => {
		const base = { id, style:compiled.indices[id]! };
		if (typeof item === "string") return { ...base, kind:"text", text:item };
		if (Array.isArray(item)) return { ...base, kind:"box", children:item };
		return "image" in item ? { ...base, kind:"image", ...item } : { ...base, kind:"shader", ...item };
	});
	const tree = CompiledLayout.assert({ root:0, compiled, nodes });
	const boxes = computeLayout(tree,{ width:200,height:100 },text,options);
	return DisplayList.assert(paint(tree,boxes,text,options));
}

function origins(style: string, source: string) {
	const run = commands(["", "text-xs w-32 h-16 "+style],[[1],source]).at(-1);
	if (run?.kind !== "text") throw Error("Expected text");
	return run.glyphs.map(g => [g.x,g.y]);
}

test("commands follow tree order: background, own text, then children and siblings", () => {
	const list = commands(["bg-black","bg-white text-xs","","size-4 border","bg-red-500"],
		[[1,2,4],"a",[3],[],"b"]);
	expect(list.map(c => c.kind)).toEqual(["rect","rect","text","rect","rect","text"]);
	expect(list[3]).toMatchObject({ fill:0, border:{ width:1, color:0xe5e7ebff } });
	expect(list[2]).toMatchObject({ style:{ size:12, font:0, color:0xff } });
});

test("a ring surrounds the box, follows its corners and goes under its background", () => {
	const box = "relative left-4 top-4 shrink-0 size-10 ";
	const list = commands(["items-start",box+"rounded-lg bg-black ring-2 ring-white",box+"ring opacity-50",box+"ring-0",
		box+"ring-2 ring-transparent"],[[1,2,3,4],[],[],[],[]]);
	expect(list).toHaveLength(3);
	expect(list[0]).toMatchObject({
		rect:{ x:14,y:14,width:44,height:44 }, radii:[10,10,10,10], fill:0, border:{ width:2,color:0xffffffff },
	});
	expect(list[1]).toMatchObject({ rect:{ x:16,y:16,width:40,height:40 }, fill:0xff });
	expect(list[2]).toMatchObject({ radii:[0,0,0,0], border:{ width:3,color:0x3b82f640 } });
});

test("text placement follows flex alignment, text alignment and the padding box", () => {
	expect(origins("","ab")).toEqual([[0,9],[12,9]]);
	expect(origins("items-center justify-center","ab")).toEqual([[52,35],[64,35]]);
	expect(origins("items-end justify-end pr-2 pb-1","a")).toEqual([[108,57]]);
	expect(origins("flex-col items-center justify-end","a")).toEqual([[58,61]]);
	expect(origins("text-right border-2","a")).toEqual([[114,11]]);
	expect(origins("text-center","ab\nc")).toEqual([[52,9],[64,9],[58,21]]);
	// A flex item shrinks to its longest line, unless the text wraps.
	expect(origins("justify-end text-center","ab\nc")).toEqual([[104,9],[116,9],[110,21]]);
	expect(origins("justify-end","ab|c")).toEqual([[0,9],[12,9],[0,21]]);
});

test("text with whitespace-nowrap stays in one line, clipped by its own box", () => {
	const wrapping: LayoutText = (source,size,max) =>
		text(source.replaceAll(" ",source.length*size > max ? "|" : " "),size,max,0);
	function lines(style: string) {
		const compiled = compileStyles(["items-center w-10 h-6","text-xs "+style]);
		const tree = CompiledLayout.assert({ root:0,compiled,nodes:[
			{ id:0,style:compiled.indices[0],kind:"box",children:[1] },
			{ id:1,style:compiled.indices[1],kind:"text",text:"ab cd" },
		] });
		const boxes = computeLayout(tree,{ width:200,height:100 },wrapping);
		const run = paint(tree,boxes,wrapping).at(-1);
		if (run?.kind !== "text") throw Error("Expected text");
		return { rect:boxes[1]!.rect, clip:run.clip.rect.width, rows:new Set(run.glyphs.map(g => g.y)).size };
	}
	expect(lines("")).toMatchObject({ rect:{ width:40,height:24 }, clip:200, rows:2 });
	expect(lines("whitespace-nowrap overflow-hidden")).toMatchObject({ rect:{ width:40,height:12 }, clip:40, rows:1 });
});

test("opacity multiplies through descendants and drops invisible commands", () => {
	const list = commands(["opacity-50 bg-white","opacity-50 text-white","opacity-0 bg-white","bg-white","size-4","size-4"],
		[[1,2,4,5],"a",[3],[],{ image:3 },{ slot:1 }]);
	expect(list).toHaveLength(4);
	expect(list[0]).toMatchObject({ kind:"rect", fill:0xffffff80 });
	expect(list[1]).toMatchObject({ kind:"text", style:{ color:0xffffff40 } });
	expect(list[2]).toMatchObject({ kind:"image", image:3, opacity:0.5 });
	expect(list[3]).toMatchObject({ kind:"shader", slot:1, opacity:0.5 });
});

test("a scroll container keeps its border, clips its content and skips hidden rows", () => {
	const rows = [1,2,3].map(() => "h-10 shrink-0 bg-black text-white text-xs");
	const list = commands(["items-start","flex-col w-20 h-12 border-2 overflow-scroll",...rows],
		[[1],[2,3,4],"a","b","c"],{ scroll:{ 1:{ x:0,y:44 } } });
	const [frame,...content] = list;
	expect(frame).toMatchObject({ rect:{ width:80,height:48 }, clip:{ rect:{ width:200,height:100 } } });
	// Row "a" is scrolled out, "b" and "c" are cut by the top and bottom edges.
	expect(content.map(c => c.kind)).toEqual(["rect","text","rect","text"]);
	for (const c of content) expect(c.clip.rect).toEqual({ x:2,y:2,width:76,height:44 });
	expect(content[0]).toMatchObject({ rect:{ y:-2 } });
});

test("text in a clipped box uses the inner clip while its background does not", () => {
	const [box,run] = commands(["","bg-black border-4 overflow-hidden size-10 text-xs"],[[1],"abcdef"]);
	expect(box!.clip.rect).toEqual({ x:0,y:0,width:200,height:100 });
	expect(run!.clip.rect).toEqual({ x:4,y:4,width:32,height:32 });
});

test("states and themes reach the commands", () => {
	const list = commands(["bg-surface hover:bg-red-500"],[[]],{ states:{ 0:{ hover:true } } });
	expect(list[0]).toMatchObject({ fill:0xef4444ff });
	expect(commands(["bg-surface"],[[]])[0]).toMatchObject({ fill:0x09090bff });
});
