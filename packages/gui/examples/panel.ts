import { computeLayout, type MeasureText } from "../src/layout/index.js";
import { type } from "arktype";
import { type CompiledLayout, type Point } from "../src/schema/index.js";
import { resolveStyle } from "../src/style/resolve.js";

const Control = type("'slider' | 'reset' | 'apply' | 'theme'");
type Control = typeof Control.infer;
export const PanelState = type({
	draft: "0 <= number <= 20", applied: "0 <= number <= 20",
	theme: "0 | 1", hover: Control.or("null"), pressed: Control.or("null"),
});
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
	const list = computeLayout({ ...layout, nodes },{ width,height },measure,options);
	const rects = new Map(list.map(box => [box.id,box.rect]));
	const byId = new Map(nodes.map(node => [node.id,node]));
	function style(key: keyof typeof ids) {
		const node = byId.get(ids[key])!;
		return resolveStyle(layout.compiled,node.style,states[node.id],state.theme);
	}
	function label(key: keyof typeof ids) {
		const node = byId.get(ids[key])!;
		if (node.kind !== "text") throw Error("Expected panel label");
		return node.text;
	}
	return {
		list, style, label, panel: rects.get(ids.panel)!, slider: rects.get(ids.slider)!,
		reset: rects.get(ids.reset)!, apply: rects.get(ids.apply)!, theme: rects.get(ids.theme)!,
		heading: rects.get(ids.heading)!, gravity: rects.get(ids.gravity)!, value: rects.get(ids.value)!,
		low: rects.get(ids.low)!, high: rects.get(ids.high)!, applied: rects.get(ids.applied)!,
		divider: rects.get(ids.divider)!,
	};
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
