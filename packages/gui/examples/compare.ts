import { TextEngine } from "../../vector/src/text.js";
import { initialState, Panel } from "./panel.js";
import { styles } from "./styles.js";
import { compileStyles } from "../src/compiler/index.js";
import { computeLayout } from "../src/layout/index.js";
import { paint, type LayoutText } from "../src/paint/index.js";
import { CompiledLayout, Point, Rect, type DisplayList } from "../src/schema/index.js";
import { Ui } from "../src/view/index.js";

const dir = import.meta.dir;
const fonts = dir + "/../../vector/public/generated/intel/";
const engines = await Promise.all(["","bold/"].map(async path =>
	new TextEngine(await Bun.file(fonts+path+"font.json").json())));
const server = Bun.serve({
	hostname:"127.0.0.1", port:0,
	routes:{
		"/": () => new Response(Bun.file(dir+"/reference.html")),
		"/regular.ttf": () => new Response(Bun.file(fonts+"reference.ttf")),
		"/bold.ttf": () => new Response(Bun.file(fonts+"bold/reference.ttf")),
	},
});

// Read DOM geometry and line ends only after the actual fonts have loaded.
const inspect = `(async () => {
	await document.fonts.ready;
	const boxes = Array.from(document.querySelectorAll("body, #panel, #panel *"),element => {
		const { x,y,width,height } = element.getBoundingClientRect();
		return { name:element.id || element.parentElement.id + " " + element.localName, rect:{ x,y,width,height } };
	});
	const text = document.querySelector("#probe").firstChild;
	const range = document.createRange();
	const lines = [];
	let top;
	for (let i=0; i<text.length; i++) {
		range.setStart(text,i);
		range.setEnd(text,i+1);
		const y = range.getBoundingClientRect().top;
		if (y !== top) lines.push(i);
		top = y;
	}
	// Left edge of the first character and vertical center of each rendered line.
	const runs = [];
	for (const element of document.querySelectorAll("#panel *, #centered")) {
		const node = element.firstChild;
		if (node?.nodeType !== Node.TEXT_NODE || !node.data.trim()) continue;
		const rows = [];
		runs.push({ name:node.data, rows });
		for (let i=0; i<node.length; i++) {
			range.setStart(node,i);
			range.setEnd(node,i+1);
			const { x,y,height } = range.getBoundingClientRect();
			if (y+height/2 !== rows.at(-1)?.y) rows.push({ x,y:y+height/2 });
		}
	}
	return { boxes, lines, runs, text:text.data };
})()`;

const layoutText: LayoutText = (str,size,max,face) => engines[face]!.layout(str,size,max);
const note = "Change gravity to preview the simulation before applying changes.";
const noteStyles = compileStyles(["items-start","w-48 p-2 border-2 text-sm text-center"]);
const noteTree = CompiledLayout.assert({ root:0, compiled:noteStyles, nodes:[
	{ id:0, style:noteStyles.indices[0], kind:"box", children:[1] },
	{ id:1, style:noteStyles.indices[1], kind:"text", text:note },
] });

// Origins of the painted lines, converted from the baseline to the line center.
function paintedLines(list: DisplayList) {
	return list.filter(c => c.kind === "text").map(({ style,glyphs }) => {
		const { ascent,descent } = engines[style.font]!.font;
		const rows: Point[] = [];
		for (const g of glyphs) {
			const y = g.y-(ascent+descent)/2*style.size;
			if (y !== rows.at(-1)?.y) rows.push({ x:g.x,y });
		}
		return rows;
	});
}

try {
	for (const [width,height] of [[400,400],[760,500]] as const) {
		// The longest option must fit in the select.
		const state = { ...initialState(), solver:"Runge-Kutta 4" };
		const ui = new Ui({ view:() => Panel({ state }), styles, text:layoutText });
		ui.frame({ width,height });
		// The reference shows the open list and places it with CSS anchor positioning.
		const { x,y } = ui.boxes.find(box => ui.element(box.id)!.key === "solver")!.rect;
		for (const action of ["down","up"] as const) ui.pointer(action,{ x:x+5,y:y+5 });
		const commands = ui.frame({ width,height });
		for (const scale of [1,2]) {
			const out = dir + "/../dist/reference-" + width + "-" + scale;
			const child = Bun.spawn(["bun",dir+"/../../../tools/frames.ts",server.url.href,
				"--out",out,"--size",width+"x"+height,"--scale",String(scale),
				"--wait","document.fonts.status === 'loaded'","--eval",inspect], { stdout:"ignore",stderr:"inherit" });
			if (await child.exited) throw Error("Reference capture failed");
			const { boxes,lines,runs,text } = await Bun.file(out+"/result.json").json() as {
				boxes: { name: string; rect: unknown }[]; runs: { name: string; rows: unknown }[]; lines: number[]; text: string;
			};
			let worst = 0;
			if (boxes.length !== ui.boxes.length) throw Error("Elements "+ui.boxes.length+" vs CSS "+boxes.length);
			for (const [i,{ name,rect }] of boxes.entries()) {
				const actual = ui.boxes[i]!.rect;
				const expected = Rect.assert(rect);
				for (const field of ["x","y","width","height"] as const) {
					const delta = Math.abs(actual[field]-expected[field]);
					if (delta > 0.25) throw Error(name+"."+field+" "+actual[field]+" vs CSS "+expected[field]);
					worst = Math.max(worst,delta);
				}
			}
			const noteBoxes = computeLayout(noteTree,{ width,height },layoutText);
			const painted = [
				...paintedLines(commands),
				...paintedLines(paint(noteTree,noteBoxes,layoutText)),
			];
			// Both sides list the text in document order.
			if (runs.length !== painted.length) throw Error("Text runs "+painted.length+" vs CSS "+runs.length);
			let shiftX = 0, shiftY = 0;
			runs.forEach(({ name,rows },i) => {
				const expected = Point.array().assert(rows), actual = painted[i]!;
				if (expected.length !== actual.length)
					throw Error(name+" has "+actual.length+" lines vs CSS "+expected.length);
				expected.forEach((row,n) => {
					const dx = Math.abs(row.x-actual[n]!.x), dy = Math.abs(row.y-actual[n]!.y);
					// Chrome rounds ascent, descent and half the leading to whole pixels.
					if (dx > 0.25 || dy > 1) throw Error(name+" line "+n+" "+JSON.stringify([actual[n],row]));
					shiftX = Math.max(shiftX,dx);
					shiftY = Math.max(shiftY,dy);
				});
			});
			const starts =engines[0]!.layout(text,14,width-200).lines.map(line => line.start);
			if (JSON.stringify(lines) !== JSON.stringify(starts)) throw Error("Line starts "+starts+" vs CSS "+lines);
			console.log(width,"DPR",scale,"max delta",worst.toFixed(3),"px, text",shiftX.toFixed(3),shiftY.toFixed(3),"px, line starts",starts);
		}
	}
} finally {
	server.stop(true);
}
