import { expect, test } from "bun:test";
import { initialState, Panel } from "../examples/panel.js";
import { styles } from "../examples/styles.js";
import type { Point } from "../src/schema/index.js";
import { Ui, type PointerAction } from "../src/view/index.js";

function open(width = 760, height = 500) {
	const state = initialState();
	const ui = new Ui({
		view: () => Panel({ state }),
		styles,
		text: (str, size) => ({ width: str.length * size * 0.6, height: size, lines: [] }),
		theme: () => state.theme,
	});
	ui.frame({ width, height });
	const rect = (key: string) => ui.boxes.find(box => ui.element(box.id)!.key === key)!.rect;
	const middle = (key: string): Point => {
		const { x, y, width, height } = rect(key);
		return { x: x + width / 2, y: y + height / 2 };
	};
	const send = (action: PointerAction, at: string | Point) =>
		ui.pointer(action, typeof at === "string" ? middle(at) : at);
	return { state, ui, rect, send };
}

test("the slider and buttons follow the card when space gets tight", () => {
	const wide = open(), narrow = open(400, 400);
	expect(narrow.ui.boxes[1]!.rect.width).toBe(336);
	const slider = narrow.rect("gravity"), apply = narrow.rect("apply");
	expect(slider.width).toBe(wide.rect("gravity").width - 48);
	expect(apply.x + apply.width).toBe(slider.x + slider.width);
	narrow.send("down", "gravity");
	expect(narrow.state.draft).toBe(10);
});

test("dragging clamps the draft, apply commits it and reset edits the draft", () => {
	const { state, send } = open();
	send("down", "gravity");
	expect(state.draft).toBe(10);
	send("move", { x: 0, y: 0 });
	expect(state.draft).toBe(0);
	send("up", { x: 750, y: 0 });
	expect(state.draft).toBe(20);
	send("move", "gravity");
	expect(state).toMatchObject({ draft: 20, applied: 9.8, theme: 0 });
	for (const key of ["apply", "reset"]) {
		send("down", key);
		send("up", key);
	}
	expect(state).toMatchObject({ draft: 9.8, applied: 20, theme: 0 });
});

test("a button requires press and release on the same target without cancellation", () => {
	const { state, send } = open();
	send("down", "reset");
	send("up", "theme");
	expect(state.theme).toBe(0);
	send("down", "theme");
	send("cancel", "theme");
	send("up", "theme");
	expect(state.theme).toBe(0);
	send("down", "theme");
	send("up", "theme");
	expect(state.theme).toBe(1);
});
