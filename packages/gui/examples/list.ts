import { compileStyles } from "../src/compiler/index.js";
import { computeLayout } from "../src/layout/index.js";
import { paint, type LayoutText } from "../src/paint/index.js";
import { CompiledLayout, type LayoutNode } from "../src/schema/index.js";

// Clipping and stacking: a scrolled list with rounded corners, a popup over it
// and over a later sibling. list.html is the same screen in plain CSS.
const classes: string[] = [];
const nodes: LayoutNode[] = [];
function add(style: string, content: number[] | string) {
	const id = nodes.length, index = classes.push(style)-1;
	nodes.push(typeof content === "string"
		? { id, style:index, kind:"text", text:content }
		: { id, style:index, kind:"box", children:content });
	return id;
}
const rows = Array.from({ length:12 },(_,i) => add(
	"shrink-0 h-8 px-3 items-center text-sm rounded "+(i%2 ? "bg-zinc-800 text-zinc-300" : "bg-indigo-900 text-white"),
	"Row "+(i+1)+" gęślą jaźń"));
export const listId = add("flex-col gap-1 p-2 w-64 h-48 border-4 border-indigo-400 rounded-3xl bg-zinc-900 overflow-scroll",rows);
const note = add("w-56 h-48 p-4 rounded-xl bg-zinc-800 text-zinc-300 text-base text-center overflow-hidden",
	"This long centered paragraph is cut off at the bottom of its box, in the middle of a line of text, exactly where the padding box ends and nothing below may show through.");
const faded = add("absolute left-10 top-44 w-72 h-10 items-center justify-center rounded-full bg-amber-400 text-black text-sm font-bold",
	"Popup over both");
const root = add("items-start gap-6 p-6",[listId,note,faded]);
const compiled = compileStyles(classes);
for (const node of nodes) node.style = compiled.indices[node.style]!;
export const tree = CompiledLayout.assert({ root,compiled,nodes });

export function listScreen(width: number, height: number, text: LayoutText, y: number) {
	const options = { scroll:{ [listId]:{ x:0,y } } };
	const boxes = computeLayout(tree,{ width,height },text,options);
	return { boxes, commands:paint(tree,boxes,text,options) };
}
