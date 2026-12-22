import { computeLayout, type MeasureText } from "../src/layout/index.js";
import { paint, type LayoutText } from "../src/paint/index.js";
import { scope } from "@schema-pop/schema";
import type { CompiledLayout, Point } from "../src/schema/index.js";
import { resolveStyle } from "../src/style/resolve.js";

const $panel = scope({
	Control: "'slider' | 'reset' | 'apply' | 'theme'",
	Gravity: "0 <= number <= 20",
	PanelState: {
		draft: "Gravity",
		applied: "Gravity",
		theme: "0 | 1",
		hover: "Control | null",
		pressed: "Control | null",
	},
});
export const { Control, PanelState } = $panel.export();
export type Control = typeof Control.infer;
export type PanelState = typeof PanelState.infer;

export function initialState(): PanelState {
	return { draft: 9.8, applied: 9.8, theme: 0, hover: null, pressed: null };
}

export const ids = {
	root: 0, panel: 1, header: 2, heading: 3, theme: 4, body: 5, row: 6, gravity: 7,
	value: 8, slider: 9, range: 10, low: 11, high: 12, divider: 13, footer: 14,
	applied: 15, reset: 16, apply: 17,
} as const;

export function panelBoxes(layout: CompiledLayout, width: number, height: number,
	measure: MeasureText, state: PanelState) {
	const states = Object.fromEntries((["reset","apply","theme"] as const).map(key =>
		[ids[key], { hover: state.hover === key, active: state.pressed === key }]));
	const options = { theme: state.theme, states };
	const values = new Map<number,string>([
		[ids.value, state.draft.toFixed(1)], [ids.applied, "Applied " + state.applied.toFixed(1)],
		[ids.theme, state.theme ? "Dark" : "Light"],
	] as const);
	const nodes = layout.nodes.map(node => node.kind === "text"
		? { ...node, text: values.get(node.id) ?? node.text } : node);
	const tree = { ...layout, nodes };
	const list = computeLayout(tree,{ width,height },measure,options);
	const rects = new Map(list.map(box => [box.id,box.rect]));
	return {
		tree, options, list, panel: rects.get(ids.panel)!, slider: rects.get(ids.slider)!,
		reset: rects.get(ids.reset)!, apply: rects.get(ids.apply)!, theme: rects.get(ids.theme)!,
	};
}

// The slider is not a widget yet, so the panel appends its track and thumb.
export function panelCommands(boxes: ReturnType<typeof panelBoxes>, text: LayoutText, state: PanelState) {
	const { tree, options, list, slider } = boxes;
	const commands = paint(tree,list,text,options);
	function style(id: number) {
		return resolveStyle(tree.compiled,tree.nodes.find(node => node.id === id)!.style,{},state.theme);
	}
	const { clip } = list.find(box => box.id === ids.slider)!;
	function pill(x: number, width: number, height: number, fill: number) {
		const rect = { x, y:slider.y+(slider.height-height)/2, width, height };
		commands.push({ kind:"rect", clip, rect, fill, radii:[16,16,16,16] });
	}
	const accent = style(ids.slider).textColor!;
	const left = slider.x+8, span = slider.width-16, progress = span*state.draft/20;
	pill(left,span,6,style(ids.divider).background!);
	pill(left,progress,6,accent);
	pill(left+progress-8,16,16,accent);
	pill(left+progress-3,6,6,0xffffffff);
	return commands;
}

export function pointer(state: PanelState, boxes: ReturnType<typeof panelBoxes>,
	event: "move" | "down" | "up" | "cancel", point: Point) {
	if (event === "cancel") {
		state.hover = state.pressed = null;
		return;
	}
	const controls: Control[] = ["slider", "reset", "apply", "theme"];
	state.hover = controls.find(id => {
		const r = boxes[id];
		return point.x >= r.x && point.x < r.x+r.width && point.y >= r.y && point.y < r.y+r.height;
	}) ?? null;
	if (event === "down") state.pressed = state.hover;
	if (state.pressed === "slider") {
		const t = (point.x - boxes.slider.x - 8) / (boxes.slider.width - 16);
		state.draft = Math.round(200 * Math.min(1, Math.max(0, t))) / 10;
	}
	if (event === "up") {
		if (state.hover === state.pressed) {
			if (state.hover === "theme") state.theme = state.theme === 0 ? 1 : 0;
			if (state.hover === "reset") state.draft = 9.8;
			if (state.hover === "apply") state.applied = state.draft;
		}
		state.pressed = null;
	}
}
