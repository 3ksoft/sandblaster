/** @jsxImportSource #gui */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { collectClasses } from "../src/compiler/collect.js";
import { compileSheet } from "../src/compiler/index.js";
import type { Element, KeyInput } from "../src/index.js";
import { CompiledLayout } from "../src/schema/index.js";
import { createTreeBuilder } from "../src/view/tree.js";
import { Ui, type UiOptions } from "../src/view/index.js";

const styles = compileSheet(collectClasses(readFileSync(import.meta.path, "utf8"), import.meta.path));

function open(view: () => Element, options: Partial<UiOptions> = {}) {
	const ui = new Ui({
		view, styles, text: (source, size) => ({ width: source.length * size, height: size, lines: [] }), ...options,
	});
	// Keys of the painted elements with the focused one in brackets, by its ring.
	const keys = () => {
		const list = ui.frame({ width: 100, height: 100 });
		const rings = list.flatMap(c => c.kind === "rect" && c.border?.width === 1 ? [c.rect] : []);
		return ui.boxes.flatMap(({ id, rect: { x, y } }) => {
			const key = ui.element(id)!.key;
			return key === null ? [] : [rings.some(r => r.x === x - 1 && r.y === y - 1) ? `[${key}]` : key];
		}).join(" ");
	};
	const press = (...codes: string[]) => codes.map(code => ui.key({
		code, key: code, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, repeat: false,
	} satisfies KeyInput)).at(-1);
	const click = (x: number, y: number) =>
		[ui.pointer("down", { x, y }), ui.pointer("up", { x, y })];
	keys();
	return { ui, keys, press, click };
}

// A select in the top left corner with a button to the right. Its options are 10 high from y = 20.
function select(options: Partial<UiOptions> = {}) {
	const state = { value: "b", disabled: false, shown: true, log: "" };
	const view = () => <div class="items-start bg-white">
		{state.shown && <button key="select" class="w-10 h-5 focus:ring-1" disabled={state.disabled} popup={() =>
			<div class="flex-col">
				{["a", "b", "c"].map(name => <button key={name} autofocus={name === state.value} class="h-2.5 focus:ring-1"
					onPress={() => { state.value = name; }} />)}
			</div>} />}
		<button key="other" class="w-10 h-20 focus:ring-1" onPress={() => { state.log += "other "; }} />
	</div>;
	return { state, ...open(view, options) };
}

test("the popup is a tree of its own under the node that opens it", () => {
	const build = createTreeBuilder(styles);
	const view = () => <div><button popup={() => <div>{"list"}</div>}>open</button></div>;
	const closed = build(view());
	const button = Array.from(closed.nodes).find(([, { node }]) => node.kind === "text")![0];
	expect(closed.layout.nodes).toHaveLength(2);
	const { layout, nodes } = build(view(), button);
	CompiledLayout.assert(layout);
	const { popup } = nodes.get(button)!.node;
	expect(nodes.get(popup!)).toMatchObject({ parent: null, node: { kind: "text", text: "list" } });
	// Opened again it is a new element, so the autofocus works again.
	build(view());
	expect(build(view(), button).nodes.get(button)!.node.popup).toBeGreaterThan(popup!);
});

test("a click opens the list on the current option and a click on another one chooses it", () => {
	const { state, keys, click, ui } = select();
	expect(keys()).toBe("select other");
	click(5, 5);
	expect(keys()).toBe("select other a [b] c");
	ui.pointer("move", { x: 5, y: 45 });
	expect(keys()).toBe("select other a b [c]");
	click(5, 45);
	expect([keys(), state.value]).toEqual(["[select] other", "c"]);
	click(5, 5);
	expect(keys()).toBe("select other a b [c]");
});

test("keys open the list, stay inside of it and choose", () => {
	const { state, keys, press } = select({ shortcuts: { Escape: () => { state.log += "shortcut "; } } });
	press("ArrowDown", "Enter");
	expect(keys()).toBe("select other a [b] c");
	press("ArrowDown");
	expect(keys()).toBe("select other a b [c]");
	press("ArrowDown");
	expect(keys()).toBe("select other [a] b c");
	press("ArrowRight", "Tab", "Tab", "Tab");
	expect(keys()).toBe("select other [a] b c");
	press("Space");
	expect([keys(), state.value]).toEqual(["[select] other", "a"]);
	// Escape closes the list before it can be a shortcut.
	press("Enter", "ArrowDown", "Escape");
	expect([keys(), state]).toMatchObject(["[select] other", { value: "a", log: "" }]);
	press("Escape");
	expect(state.log).toBe("shortcut ");
});

test("a press outside only closes the list", () => {
	const { state, keys, click, ui } = select();
	for (const [x, y] of [[50, 5], [5, 5]] as const) {
		click(5, 5);
		ui.pointer("move", { x: 50, y: 40 });
		expect(keys()).toBe("select other a [b] c");
		expect(click(x, y)).toEqual([true, true]);
		expect([keys(), state]).toMatchObject(["[select] other", { value: "b", log: "" }]);
	}
	click(50, 5);
	expect(state.log).toBe("other ");
});

test("over a game an open list takes all input and then gives it back", () => {
	const { state, keys, click, press, ui } = select({ input: "overlay" });
	const root = { x: 95, y: 95 };
	expect(press("ArrowDown")).toBe(false);
	click(5, 5);
	expect([keys(), press("ArrowDown"), press("KeyW")]).toEqual(["select other a [b] c", true, true]);
	// Gamepads stay with the game.
	expect(ui.nav("down")).toBe(false);
	press("Enter");
	expect([keys(), state.value, press("KeyW")]).toEqual(["select other", "c", false]);
	click(5, 5);
	expect([press("Escape"), press("Escape")]).toEqual([true, false]);
	click(5, 5);
	expect(ui.wheel(root, { x: 0, y: 5 })).toBe(true);
	expect([click(95, 95), press("KeyW")]).toEqual([[true, true], false]);
});

test("a press beside a transparent overlay closes the list without reaching the game", () => {
	const { click } = open(() => <div class="items-start">
		<button class="w-10 h-5" popup={() => <div class="h-5" />} />
	</div>, { input: "overlay" });
	expect(click(80, 80)).toEqual([false, false]);
	click(5, 5);
	expect(click(80, 80)).toEqual([true, true]);
	expect(click(80, 80)).toEqual([false, false]);
});

test("the list closes with the element that opened it", () => {
	const { state, keys, click, press, ui } = select({ input: "overlay" });
	for (const change of [() => { state.disabled = true; }, () => { state.shown = false; }]) {
		state.disabled = false;
		ui.update();
		click(5, 5);
		expect(keys()).toBe("select other a [b] c");
		change();
		ui.update();
		expect(press("KeyW")).toBe(false);
		expect(keys()).toBe(state.shown ? "select other" : "other");
	}
});

test("a hidden opener does not leave the input with an invisible list", () => {
	const state = { folded: false };
	const { ui, click, press } = open(() => <div>
		<div class={state.folded ? "hidden" : "items-start"}>
			<button class="w-10 h-5" popup={() => <div class="h-5" />} />
		</div>
	</div>, { input: "overlay" });
	click(5, 5);
	expect(press("KeyW")).toBe(true);
	state.folded = true;
	ui.update();
	expect(press("KeyW")).toBe(false);
});

test("a popup may hold a text field, and hovering does not interrupt typing", () => {
	const log: string[] = [];
	const { ui, keys, click, press } = open(() => <div class="items-start">
		<button key="open" class="w-10 h-5 focus:ring-1" popup={() => <div class="flex-col">
			<input key="field" autofocus class="h-5 focus:ring-1" value="" onCommit={text => log.push(text)} />
			<button key="ok" class="h-5 focus:ring-1" onPress={() => log.push("ok")} />
		</div>} />
	</div>);
	click(5, 5);
	expect(keys()).toBe("open [field] ok");
	ui.pointer("move", { x: 5, y: 45 });
	expect(keys()).toBe("open [field] ok");
	ui.key({ code: "KeyX", key: "x", shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, repeat: false });
	press("Enter");
	expect([keys(), log.splice(0)]).toEqual(["open [field] ok", ["x"]]);
	ui.key({ code: "KeyY", key: "y", shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, repeat: false });
	click(5, 45);
	expect([keys(), log.splice(0)]).toEqual(["[open]", ["y", "ok"]]);
	// A press outside keeps the typed text, Escape first drops it and then closes.
	click(5, 5);
	ui.key({ code: "KeyZ", key: "z", shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, repeat: false });
	click(80, 80);
	expect([keys(), log.splice(0)]).toEqual(["[open]", ["z"]]);
	click(5, 5);
	ui.key({ code: "KeyZ", key: "z", shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, repeat: false });
	press("Escape");
	expect(keys()).toBe("open [field] ok");
	press("Escape");
	expect([keys(), log]).toEqual(["[open]", []]);
});
