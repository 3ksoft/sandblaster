/** @jsxImportSource #gui */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { collectClasses } from "../src/compiler/collect.js";
import { compileSheet } from "../src/compiler/index.js";
import type { Element, KeyInput, Nav } from "../src/index.js";
import { Ui, type UiOptions } from "../src/view/index.js";

const styles = compileSheet(collectClasses(readFileSync(import.meta.path, "utf8"), import.meta.path));

// Every focusable element here has ring-1, so the ring in the display list shows what has focus.
function open(view: () => Element, options: Partial<UiOptions> = {}) {
	const ui = new Ui({
		view, styles, text: (str, size) => ({ width: str.length * size, height: size, lines: [] }), ...options,
	});
	const size = { width: 100, height: 100 };
	ui.frame(size);
	const focused = () => {
		const ring = ui.frame(size).find(c => c.kind === "rect" && c.border?.width === 1);
		if (ring?.kind !== "rect") return null;
		const { x, y, width, height } = ring.rect;
		const box = ui.boxes.findLast(({ rect }) =>
			Bun.deepEquals(rect, { x: x + 1, y: y + 1, width: width - 2, height: height - 2 }))!;
		return ui.element(box.id)!.key;
	};
	const nav = (name: Nav) => {
		ui.nav(name);
		return focused();
	};
	const press = (code: string, more: Partial<KeyInput> = {}) => ui.key({
		code, key: code, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, repeat: false, ...more,
	});
	const click = (x: number, y: number) => {
		const taken = ui.pointer("down", { x, y });
		ui.pointer("up", { x, y });
		return taken;
	};
	return { ui, focused, nav, press, click };
}
const nothing = () => {};

test("directions pick the closest control ahead and wrap vertically", () => {
	const { nav } = open(() => <div class="flex-col">
		<div class="gap-1">
			<button key="a" class="size-5 focus:ring-1" onPress={nothing} />
			<button key="b" class="size-5 focus:ring-1" onPress={nothing} />
			<button key="off" disabled class="size-5 focus:ring-1" onPress={nothing} />
		</div>
		<div key="wide" class="h-5 focus:ring-1" onDrag={nothing} onNav={() => false} />
		<div key="title" class="h-5 focus:ring-1" onDrag={nothing} />
		<div class="gap-1 justify-end">
			<button key="c" class="size-5 focus:ring-1" onPress={nothing} />
			<button key="d" class="size-5 focus:ring-1" onPress={nothing} />
		</div>
	</div>);
	const walk = (...events: Nav[]) => events.map(nav);
	expect(walk("down", "right", "left", "left")).toEqual(["a", "b", "a", "a"]);
	// Not to the wide one that touches the row, but diagonally to the next control on that side.
	expect(walk("right", "right", "left", "left")).toEqual(["b", "c", "b", "a"]);
	// Past the last row it enters again from the top, in the same column.
	expect(walk("down", "left", "down", "right", "down")).toEqual(["wide", "wide", "c", "d", "wide"]);
	expect(walk("up", "up")).toEqual(["b", "c"]);
	expect(walk("previous", "next", "next", "next", "previous")).toEqual(["wide", "c", "d", "a", "d"]);
});

test("onNav sees events of its descendants first, then the engine and the caller", () => {
	const log: string[] = [];
	const { ui, focused } = open(() => <div onNav={(nav, player) => {
		log.push(`root ${nav} ${player}`);
		return nav === "close";
	}}>
		<div key="slider" class="size-5 focus:ring-1" onDrag={nothing} onNav={nav => {
			log.push("slider " + nav);
			return nav === "right";
		}} />
		<button key="ok" class="size-5 focus:ring-1" onPress={() => { log.push("ok"); }} />
	</div>);
	const send = (nav: Nav, player?: number) => {
		log.length = 0;
		return [ui.nav(nav, player), focused(), ...log];
	};
	expect(send("back", 1)).toEqual([false, null, "root back 1"]);
	expect(send("confirm")).toEqual([false, null, "root confirm 0"]);
	expect(send("next")).toEqual([true, "slider", "root next 0"]);
	expect(send("right")).toEqual([true, "slider", "slider right"]);
	expect(send("confirm")).toEqual([false, "slider", "slider confirm", "root confirm 0"]);
	expect(send("next")).toEqual([true, "ok", "slider next", "root next 0"]);
	expect(send("confirm")).toEqual([true, "ok", "ok"]);
	expect(send("close")).toEqual([true, "ok", "root close 0"]);
	expect(send("tabNext")).toEqual([false, "ok", "root tabNext 0"]);
});

test("focus survives updates, moves with a press and ends with its element", () => {
	let items = ["a", "b", "c"];
	const { ui, nav, focused, click } = open(() => <div>
		{items.map(key => <button key={key} disabled={key === "x"} class="size-5 focus:ring-1" onPress={nothing} />)}
	</div>);
	const show = (...next: string[]) => {
		items = next;
		ui.update();
		return focused();
	};
	expect([nav("next"), nav("next")]).toEqual(["a", "b"]);
	expect(show("c", "b")).toBe("b");
	expect(show("c")).toBe(null);
	expect(nav("next")).toBe("c");
	expect(show("c", "b", "x")).toBe("c");
	click(25, 5);
	expect(focused()).toBe("b");
	click(80, 80);
	expect(focused()).toBe("b");
	click(45, 5);
	expect(focused()).toBe("b");
});

test("autofocus applies when an element is added", () => {
	const state = { menu: false };
	const { ui, nav, focused } = open(() => <div>
		<button key="game" class="size-5 focus:ring-1" onPress={nothing} />
		{state.menu && <button key="resume" autofocus class="size-5 focus:ring-1" onPress={nothing} />}
	</div>);
	expect(focused()).toBe(null);
	state.menu = true;
	ui.update();
	expect(focused()).toBe("resume");
	expect(nav("left")).toBe("game");
	ui.update();
	expect(focused()).toBe("game");
});

test("moving focus scrolls nested lists to the element and no further", () => {
	const { ui, nav } = open(() => <div>
		<div key="outer" class="flex-col size-16 p-2 overflow-scroll">
			<div class="shrink-0 h-10" />
			<div key="inner" class="flex-col shrink-0 h-10 overflow-scroll">
				{["a", "b", "c", "d"].map(key => <button key={key} class="shrink-0 h-5 focus:ring-1" onPress={nothing} />)}
			</div>
		</div>
	</div>);
	const offsets = () => ["outer", "inner"].map(key =>
		ui.boxes.find(box => ui.element(box.id)!.key === key)!.scroll.y);
	expect([nav("next"), ...offsets()]).toEqual(["a", 12, 0]);
	expect([nav("down"), ...offsets()]).toEqual(["b", 32, 0]);
	expect([nav("down"), ...offsets()]).toEqual(["c", 32, 20]);
	expect([nav("down"), ...offsets()]).toEqual(["d", 32, 40]);
	expect([nav("up"), ...offsets()]).toEqual(["c", 32, 40]);
	expect([nav("up"), ...offsets()]).toEqual(["b", 32, 20]);
	expect([nav("up"), ...offsets()]).toEqual(["a", 32, 0]);
});

test("a modal UI takes every key and translates them", () => {
	let pressed = 0;
	const { press, focused, click } = open(() => <div>
		<button key="a" class="size-5 focus:ring-1" onPress={() => { pressed++; }} />
		<button key="b" class="size-5 focus:ring-1" onPress={nothing} />
	</div>);
	expect(["KeyW", "Tab", "Tab"].map(code => press(code))).toEqual([true, true, true]);
	expect(focused()).toBe("b");
	press("Tab", { shiftKey: true });
	expect(focused()).toBe("a");
	press("ArrowRight", { ctrlKey: true });
	expect(focused()).toBe("a");
	for (const code of ["Enter", "Space", "NumpadEnter"]) press(code);
	press("Enter", { repeat: true });
	expect(pressed).toBe(3);
	expect(click(90, 90)).toBe(true);
});

test("an overlay leaves the keyboard to the game unless an element holds it", () => {
	const log: string[] = [];
	const { ui, press, focused, click } = open(() => <div>
		<div class="absolute left-0 top-0 w-full h-10 bg-black">
			<button key="button" class="size-5 focus:ring-1" onPress={() => { log.push("press"); }} />
			{["x", "y"].map(name => <div key={name} class="size-5 focus:ring-1" onKey={({ key }) => {
				if (key.length > 1) return false;
				log.push(name + key);
				return true;
			}} />)}
		</div>
		<span class="absolute left-0 top-16">Score</span>
	</div>, { input: "overlay" });

	expect([click(5, 5), focused(), press("Space")]).toEqual([true, null, false]);
	expect(ui.nav("next")).toBe(false);
	expect([click(25, 5), focused(), press("KeyW", { key: "w" })]).toEqual([true, "x", true]);
	// The key is not used, but the game must not see it while the field has focus.
	expect([press("F9"), press("Tab"), focused()]).toEqual([true, true, "y"]);
	expect([press("KeyA", { key: "a" }), press("Escape"), focused()]).toEqual([true, true, null]);
	expect(press("KeyA", { key: "a" })).toBe(false);
	click(25, 5);
	expect([press("Enter"), focused()]).toEqual([true, null]);
	click(25, 5);
	expect([click(5, 5), focused()]).toEqual([true, null]);
	click(25, 5);
	// Beside the panel, also on a label without a background.
	expect([click(5, 70), focused()]).toEqual([false, null]);
	expect(log).toEqual(["press", "xw", "ya", "press"]);
});

test("a press belongs to the side where it began", () => {
	const drags: number[] = [];
	const { ui } = open(() => <div>
		<div class="absolute left-0 top-0 size-10 bg-black" onDrag={({ x }) => { drags.push(x); }} />
	</div>, { input: "overlay" });
	const inside = { x: 5, y: 5 }, outside = { x: 70, y: 5 };
	const send = (...steps: ["move" | "down" | "up", typeof inside][]) => steps.map(([action, at]) => ui.pointer(action, at));
	expect(send(["down", outside], ["move", inside], ["up", inside], ["move", inside])).toEqual([false, false, false, true]);
	expect(send(["down", inside], ["move", outside], ["up", outside], ["move", outside])).toEqual([true, true, true, false]);
	expect(drags).toEqual([5, 70, 70]);
	expect([ui.wheel(inside, { x: 0, y: 1 }), ui.wheel(outside, { x: 0, y: 1 })]).toEqual([true, false]);
});

test("a passive UI takes nothing except shortcuts, which fire once per press", () => {
	let toggled = 0;
	const { ui, press, focused, click } = open(() => <div class="bg-black" onKey={() => true} autofocus>
		<button key="a" autofocus class="size-5 focus:ring-1" onPress={() => { toggled = 99; }} />
	</div>, { input: "passive", shortcuts: { F2: () => { toggled++; } } });
	expect([click(5, 5), ui.nav("next"), press("KeyA"), ui.wheel({ x: 5, y: 5 }, { x: 0, y: 1 }), focused()])
		.toEqual([false, false, false, false, null]);
	expect([press("F2"), press("F2", { repeat: true }), press("F2", { ctrlKey: true })]).toEqual([true, true, false]);
	expect(toggled).toBe(1);
});
