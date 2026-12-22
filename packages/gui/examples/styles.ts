import { compileStyles, defaultTheme } from "../src/compiler/index.js";
import { CompiledLayout, type LayoutNode } from "../src/schema/index.js";
import { ids } from "./panel.js";

const button = "items-center justify-center text-sm min-w-16 px-3 h-9 rounded-md bg-accent text-white hover:bg-blue-600 active:bg-blue-700";
const row = "flex items-center justify-between gap-2";
const classes: string[] = [];
const nodes: LayoutNode[] = [];
function add(id: number, style: string, content: number[] | string) {
	const index = classes.push(style)-1;
	nodes.push(typeof content === "string"
		? { id, style:index, kind:"text", text:content }
		: { id, style:index, kind:"box", children:content });
}
add(ids.root, "flex items-center justify-center p-8", [ids.panel]);
add(ids.panel, "flex-col w-full max-w-96 p-4 gap-4 rounded-xl border border-muted bg-surface",
	[ids.header,ids.body,ids.divider,ids.footer]);
add(ids.header, row, [ids.heading,ids.theme]);
add(ids.heading, "text-lg font-bold text-primary", "Simulation");
add(ids.theme, "items-center justify-center w-16 h-7 rounded-full text-xs bg-track text-primary hover:bg-accent hover:text-white", "Light");
add(ids.body, "flex-col gap-1", [ids.row,ids.slider,ids.range]);
add(ids.row, row, [ids.gravity,ids.value]);
add(ids.gravity, "text-sm text-primary", "Gravity");
add(ids.value, "text-sm text-primary", "9.8");
add(ids.slider, "h-8 text-accent", []); // The demo draws the track in this color.
add(ids.range, row, [ids.low,ids.high]);
add(ids.low, "text-xs text-secondary", "0");
add(ids.high, "text-xs text-secondary", "20");
add(ids.divider, "h-px bg-track", []);
add(ids.footer, "flex items-center gap-2", [ids.applied,ids.reset,ids.apply]);
add(ids.applied, "grow text-xs text-secondary", "Applied 9.8");
add(ids.reset, button, "Reset");
add(ids.apply, button, "Apply");

const compiled = compileStyles(classes, [
	{ ...defaultTheme, secondary:"zinc-400", track:"zinc-800" },
	{ surface:"white", primary:"zinc-950", muted:"zinc-300", accent:"indigo-600", secondary:"zinc-600", track:"zinc-200" },
]);
for (const node of nodes) node.style = compiled.indices[node.style]!;
export const panelData = CompiledLayout.assert({ root:ids.root, compiled, nodes });
if (import.meta.main)
	await Bun.write(new URL("../dist/panel.json", import.meta.url), JSON.stringify(panelData, null, 2));
