/** @jsxImportSource #gui */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { collectClasses } from "../src/compiler/collect.js";
import { compileSheet } from "../src/compiler/index.js";
import type { Element } from "../src/index.js";
import { Ui, type UiOptions } from "../src/view/index.js";

const styles = compileSheet(collectClasses(readFileSync(import.meta.path, "utf8"), import.meta.path));

function open(view: () => Element, options: Partial<UiOptions> = {}) {
	const ui = new Ui({
		view, styles, text: (source, size) => ({ width: source.length * size, height: size, lines: [] }), ...options,
	});
	const keys = () => {
		ui.frame({ width: 100, height: 100 });
		return ui.boxes.flatMap(({ id }) => ui.element(id)!.key ?? []).join(" ");
	};
	const press = (code: string) => ui.key({
		code, key: code, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, repeat: false,
	});
	const move = (y: number, x = 5) => ui.pointer("move", { x, y });
	const click = (y: number, x = 5) => [ui.pointer("down", { x, y }), ui.pointer("up", { x, y })];
	keys();
	return { ui, keys, press, move, click };
}

// Two rows, 20 high, with a button in the left half. The hint of a row covers the next 20.
function rows(options: Partial<UiOptions> = {}) {
	const state = { shown: true, log: "" };
	const view = () => <div class="flex-col">
		{["a", "b"].map(name => (name === "b" || state.shown) &&
			<div key={name} class="h-5" tooltip={() => <div key={"about-" + name} class="h-5 bg-white" />}>
				<button key={name + "-button"} class="w-10" onPress={() => { state.log += name; }} />
			</div>)}
	</div>;
	return { state, ...open(view, options) };
}
const plain = "a a-button b b-button";

test("a tooltip shows half a second after the pointer has come to the element", () => {
	const { ui, keys, move } = rows();
	expect([ui.tick(900), keys()]).toEqual([null, plain]);
	move(5);
	expect([ui.tick(1000), ui.tick(1200), keys()]).toEqual([500, 300, plain]);
	// Moving over parts of the same element does not start again.
	move(5, 80);
	keys();
	expect([ui.tick(1499), ui.dirty]).toEqual([1, false]);
	expect([ui.tick(1500), ui.dirty, keys()]).toEqual([null, true, plain + " about-a"]);
	move(6);
	expect([ui.tick(9000), keys()]).toEqual([null, plain + " about-a"]);
	move(25);
	expect([ui.tick(9000), keys(), ui.tick(9500), keys()]).toEqual([500, plain, null, plain + " about-b"]);
	move(60);
	expect(keys()).toBe(plain);
	move(5);
	ui.tick(0);
	ui.pointer("cancel", { x: 0, y: 0 });
	expect([ui.tick(500), keys()]).toEqual([null, plain]);
});

test("a press and a key hide the tooltip until the pointer comes to another element", () => {
	const { state, ui, keys, move, click, press } = rows();
	for (const act of [() => click(5), () => press("KeyW")]) {
		move(5);
		ui.tick(0);
		ui.tick(500);
		expect(keys()).toBe(plain + " about-a");
		act();
		expect([keys(), ui.tick(1000)]).toEqual([plain, null]);
		move(6);
		expect([ui.tick(1000), ui.tick(2000), keys()]).toEqual([null, null, plain]);
		move(25);
	}
	expect(state.log).toBe("a");
	// Also before it has shown.
	move(5);
	ui.tick(0);
	click(5);
	expect([ui.tick(500), keys()]).toEqual([null, plain]);
});

test("a tooltip takes no input from what is under it", () => {
	const { state, ui, keys, move, click } = rows({ input: "overlay" });
	const show = () => {
		move(5);
		ui.tick(0);
		ui.tick(500);
		expect(keys()).toBe(plain + " about-a");
	};
	show();
	expect(click(30)).toEqual([true, true]);
	expect([state.log, keys()]).toEqual(["b", plain]);
	// Beside the button only the tooltip has a background.
	move(5);
	show();
	expect(click(30, 80)).toEqual([false, false]);
	show();
	expect(ui.wheel({ x: 80, y: 30 }, { x: 0, y: 5 })).toBe(false);
});

test("a tooltip follows focus moved by keys", () => {
	const { ui, keys, press } = rows();
	press("ArrowDown");
	expect([ui.tick(0), ui.tick(500), keys()]).toEqual([500, null, plain + " about-a"]);
	press("ArrowDown");
	expect([keys(), ui.tick(600), ui.tick(1100), keys()]).toEqual([plain, 500, null, plain + " about-b"]);
	press("Enter");
	expect([keys(), ui.tick(2000)]).toEqual([plain, null]);
});

test("a tooltip goes away with its element", () => {
	const { state, ui, keys, move } = rows();
	move(5);
	ui.tick(0);
	ui.tick(500);
	expect(keys()).toBe(plain + " about-a");
	state.shown = false;
	ui.update();
	expect([keys(), ui.tick(600)]).toEqual(["b b-button", null]);
});

test("scrolling the element away from the pointer hides its tooltip in the same frame", () => {
	const { ui, keys, move } = open(() => <div class="flex-col overflow-scroll">
		{["a", "b"].map(name => <div key={name} class="shrink-0 h-20" tooltip={() => <div key={"about-" + name} class="h-5" />} />)}
	</div>);
	move(5);
	ui.tick(0);
	ui.tick(500);
	expect(keys()).toBe("a b about-a");
	ui.wheel({ x: 5, y: 5 }, { x: 0, y: 10 });
	expect(keys()).toBe("a b about-a");
	ui.wheel({ x: 5, y: 5 }, { x: 0, y: 50 });
	expect(keys()).toBe("a b about-a");
	ui.wheel({ x: 5, y: 75 }, { x: 0, y: 5 });
	move(75);
	expect(keys()).toBe("a b");
});

test("a popup replaces the tooltip of its opener and may hold elements with tooltips", () => {
	const { ui, keys, move, click, press } = open(() => <div class="items-start">
		<button key="open" class="w-10 h-5" tooltip={() => <div key="about-open" class="h-5" />} popup={() =>
			<div class="flex-col"><button key="item" class="h-5" tooltip={() => <div key="about-item" class="h-5" />} /></div>} />
	</div>);
	const wait = () => {
		ui.tick(0);
		ui.tick(500);
		return keys();
	};
	move(5);
	expect(wait()).toBe("open about-open");
	click(5);
	expect([keys(), wait()]).toEqual(["open item", "open item"]);
	// The opener is out of reach while its popup is open.
	move(6);
	expect(wait()).toBe("open item");
	move(25);
	expect(wait()).toBe("open item about-item");
	press("Escape");
	expect([keys(), wait()]).toEqual(["open", "open"]);
});
