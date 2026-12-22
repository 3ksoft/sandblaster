import { expect, test } from "bun:test";
import { compileStyles } from "../src/compiler/index.js";
import { computeLayout, type MeasureText } from "../src/layout/index.js";
import { CompiledLayout, LayoutBox, LayoutOptions } from "../src/schema/index.js";

const measure: MeasureText = (str,size,width) => ({
	width:Math.min(str.length*size,width), height:Math.ceil(str.length*size/Math.max(1,width))*size,
});

function layout(classes: string[], children: (number[] | string)[], options: LayoutOptions = {},
	text = measure, width = 200, height = 100) {
	const compiled = compileStyles(classes);
	const nodes = children.map((item,id) => {
		const style = compiled.indices[id]!;
		return typeof item === "string" ? { id,style,kind:"text",text:item } : { id,style,kind:"box",children:item };
	}).reverse();
	const tree = CompiledLayout.assert({ root:0,compiled,nodes });
	return LayoutBox.array().assert(computeLayout(tree,{width,height},text,LayoutOptions.assert(options)));
}

test("border-box padding, stretch, gaps, hidden subtrees and paint order", () => {
	const boxes = layout(["border-2 px-2 py-1 gap-3","w-10","hidden","grow","w-full"],
		[[1,2,3],[],[4],[],[]]);
	expect(boxes.map(b => b.id)).toEqual([0,1,3]);
	expect(boxes[1]!.rect).toEqual({ x:10,y:6,width:40,height:88 });
	expect(boxes[2]!.rect).toEqual({ x:62,y:6,width:128,height:88 });
	expect(layout(["hidden"],[[]])).toEqual([]);
});

test("grow redistributes the remainder after a max-width constraint", () => {
	const boxes = layout(["gap-2","w-8 grow max-w-12","w-8 grow"],[[1,2],[],[]]);
	expect(boxes.map(b => b.rect.width)).toEqual([200,48,144]);
});

test("weighted shrink honors minimums, fixed siblings and overflow", () => {
	const boxes = layout(["","w-32 min-w-28","w-16","w-12 shrink-0"],[[1,2,3],[],[],[]]);
	expect(boxes.map(b => b.rect.width)).toEqual([200,112,40,48]);
	const weighted = layout(["","w-80","w-20"],[[1,2],[],[]]);
	expect(weighted.map(b => b.rect.width)).toEqual([200,160,40]);
});

test("column min and max height with full sizes and relative offsets", () => {
	const boxes = layout(["flex-col items-end","h-full min-h-16 w-8 relative -left-1","h-full max-h-12 w-full"],
		[[1,2],[],[]]);
	expect(boxes[1]!.rect).toEqual({ x:164,y:0,width:32,height:64 });
	expect(boxes[2]!.rect).toEqual({ x:0,y:64,width:200,height:36 });
});

test("justify and align distribute remaining room on separate axes", () => {
	for (const [mode,x,y] of [["start",0,0],["center",76,40],["end",152,80]] as const) {
		const boxes = layout(["justify-"+mode+" items-"+mode+" gap-2","size-5","size-5"],[[1,2],[],[]]);
		expect(boxes[1]!.rect).toMatchObject({ x,y });
		expect(boxes[2]!.rect.x).toBe(x+28);
	}
	const boxes = layout(["justify-between gap-2","size-5","size-5","size-5"],[[1,2,3],[],[],[]]);
	expect(boxes.slice(1).map(b => b.rect.x)).toEqual([0,90,180]);
});

test("text reflows at the final inner width and grows its content-sized ancestors", () => {
	const widths: number[] = [];
	const boxes = layout(["h-fit","grow flex-col gap-1","w-24 shrink-0","font-bold text-base p-1","h-2"],
		[[1,2],[3,4],[],"abcdefghij",[]],{},(str,size,width,font) => {
			expect(font).toBe(1);
			widths.push(width);
			return measure(str,size,width,font);
		});
	expect(widths).toEqual([Infinity,96]);
	expect(boxes.map(b => b.rect.height)).toEqual([52,52,40,8,52]);
	expect(boxes[3]!.rect.y).toBe(44);
});

test("fit content skips absolute children, opposing edges stretch and end offsets anchor", () => {
	const boxes = layout(["w-fit h-fit p-2 gap-3","size-16","absolute inset-1","absolute right-2 bottom-1 size-4"],
		[[1,2,3],[],[],[]]);
	expect(boxes[0]!.rect).toEqual({ x:0,y:0,width:80,height:80 });
	expect(boxes[2]!.rect).toEqual({ x:12,y:12,width:56,height:56 });
	expect(boxes[3]!.rect).toEqual({ x:48,y:52,width:16,height:16 });
});

test("scroll clamps to content, clips descendants and leaves siblings in place", () => {
	const boxes = layout(["","w-24 flex-col overflow-scroll rounded-lg p-2","h-32 shrink-0 overflow-hidden",
		"size-40 shrink-0","grow"],[[1,4],[2],[3],[],[]],{ scroll:{ 1:{ x:-20,y:90 } } });
	expect(boxes[1]!.contentSize).toEqual({ width:96,height:144 });
	expect(boxes[1]!.scroll).toEqual({ x:0,y:44 });
	expect(boxes[1]!.clip).toEqual(boxes[0]!.clip);
	expect(boxes[1]!.contentClip.radii).toEqual([8,8,8,8]);
	expect(boxes[2]!.rect.y).toBe(-36);
	expect(boxes[3]!.clip.rect).toEqual({ x:8,y:0,width:80,height:92 });
	expect(boxes[4]!.clip.rect).toEqual(boxes[0]!.rect);
});

test("overflow clips inside the border with a reduced radius, also at fractional positions", () => {
	const boxes = layout(["items-center justify-center","border-2 rounded-lg size-20 overflow-hidden","size-40 shrink-0"],
		[[1],[2],[]],{},measure,200.3,100.7);
	const { x,y } = boxes[1]!.rect;
	expect(boxes[1]!.clip).toEqual(boxes[0]!.clip);
	expect(boxes[2]!.clip).toBe(boxes[1]!.contentClip);
	expect(boxes[2]!.clip.rect.x).toBeCloseTo(x+2);
	expect(boxes[2]!.clip.rect.y).toBeCloseTo(y+2);
	expect(boxes[2]!.clip.rect.width).toBeCloseTo(76);
	expect(boxes[2]!.clip.radii).toEqual([6,6,6,6]);
	const pill = layout(["","rounded-full border size-10 overflow-hidden"],[[1],[]]);
	expect(pill[1]!.contentClip.radii).toEqual([19,19,19,19]);
});

test("a popup stands next to its opener, above everything and inside the window", () => {
	const compiled = compileStyles(["flex-col","shrink-0","shrink-0 w-10 h-4","shrink-0 grow","shrink-0 h-5"]);
	function popup(style: string, top: number, rows: number, across = 0) {
		const list = compileStyles([style]);
		const styles = { ...compiled, styles:[...compiled.styles,...list.styles], indices:[...compiled.indices,compiled.styles.length] };
		const ids = Array.from({ length:rows },(_,i) => 10+i);
		const tree = CompiledLayout.assert({ root:0,compiled:styles,nodes:[
			{ id:0,style:compiled.indices[0],kind:"box",children:[1,2,4],place:{ left:0 } },
			{ id:1,style:compiled.indices[1],kind:"box",children:[],place:{ height:top } },
			{ id:2,style:compiled.indices[2],kind:"box",children:[],popup:3,place:{ left:across } },
			{ id:3,style:compiled.styles.length,kind:"box",children:ids },
			{ id:4,style:compiled.indices[3],kind:"box",children:[] },
			...ids.map(id => ({ id,style:compiled.indices[4],kind:"box",children:[],place:{ width:60 } })),
		] });
		const boxes = LayoutBox.array().assert(computeLayout(tree,{ width:200,height:100 },measure));
		expect(boxes.map(b => b.id)).toEqual([0,1,2,4,3,...ids]);
		// Nothing around the opener clips the popup.
		const box = boxes[4]!;
		expect(box.clip.rect).toEqual({ x:0,y:0,width:200,height:100 });
		return [box.rect.x,box.rect.y,box.rect.width,box.rect.height];
	}
	expect(popup("flex-col",10,2)).toEqual([0,26,60,40]);
	expect(popup("flex-col top-1",10,2)).toEqual([0,30,60,40]);
	expect(popup("flex-col w-full",10,2)).toEqual([0,26,40,40]);
	expect(popup("flex-col w-20",10,2)).toEqual([0,26,80,40]);
	expect(popup("flex-col h-4",10,0)).toEqual([0,26,40,16]);
	// At the bottom it opens upwards.
	expect(popup("flex-col top-1",60,2)).toEqual([0,16,60,40]);
	// Without room on either side it takes the larger one.
	expect(popup("flex-col top-1",50,9)).toEqual([0,4,60,42]);
	expect(popup("flex-col top-1",30,9)).toEqual([0,50,60,46]);
	expect(popup("flex-col top-1 max-h-6",30,9)).toEqual([0,50,60,24]);
	// At the right edge it moves to the left.
	expect(popup("flex-col",10,2,150)).toEqual([140,26,60,40]);
});

test("state overrides use stable IDs even when two nodes share the same style", () => {
	const boxes = layout(["","w-8 hover:w-12","w-8 hover:w-12"],[[1,2],[],[]],{ states:{ 2:{ hover:true } } });
	expect(boxes.map(b => b.rect.width)).toEqual([200,32,48]);
});

test("horizontal scroll includes visible overflow through an intermediate box", () => {
	const boxes = layout(["overflow-scroll","w-16","w-80 shrink-0"],[[1],[2],[]],
		{ scroll:{ 0:{ x:500,y:0 } } });
	expect(boxes[0]!.scroll).toEqual({ x:120,y:0 });
	expect(boxes[2]!.rect.x).toBe(-120);
});
