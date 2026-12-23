/** @jsxImportSource #gui */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { collectClasses } from "../src/compiler/collect.js";
import { compileSheet } from "../src/compiler/index.js";
import type { DragPoint, Element } from "../src/jsx-runtime.js";
import { CompiledLayout, StyleSheet, type Point } from "../src/schema/index.js";
import { Ui } from "../src/view/index.js";
import { createTreeBuilder } from "../src/view/tree.js";

const styles = StyleSheet.assert(compileSheet(collectClasses(readFileSync(import.meta.path, "utf8"), import.meta.path)));

function open(view: () => Element, width = 100, height = 100) {
	const ui = new Ui({
		view, styles, text: (str, size) => ({ width: str.length * size, height: size, lines: [] }),
	});
	const frame = () => ui.frame({ width, height });
	frame();
	const box = (key: string) => ui.boxes.find(b => ui.element(b.id)!.key === key)!;
	// Fill of the rectangle painted for an element.
	const fill = (key: string) => {
		const commands = frame(), { rect } = box(key);
		const command = commands.find(c => c.kind === "rect" && Bun.deepEquals(c.rect, rect));
		return command?.kind === "rect" ? command.fill : undefined;
	};
	return { ui, frame, box, fill };
}
const black = 0x000000ff, white = 0xffffffff, red = 0xef4444ff;

test("elements become nodes, with text joined from strings and numbers", () => {
	const Label = ({ count }: { count: number }) => <span>{count} of {3}</span>;
	const { layout } = createTreeBuilder(styles)(<div>
		<Label count={2} />
		{false}{null}{undefined}
		<div style={{ grow: 2 }} />
		<span>{""}</span>
	</div>);
	const tree = CompiledLayout.assert(layout);
	const root = tree.nodes.find(n => n.id === tree.root)!;
	const children = root.kind === "box" ? root.children.map(id => tree.nodes.find(n => n.id === id)!) : [];
	expect(children).toMatchObject([{ kind: "text", text: "2 of 3" }, { kind: "box", place: { grow: 2 } }, { kind: "text", text: "" }]);
});

test("IDs follow the place of an element, or its key among siblings", () => {
	const build = createTreeBuilder(styles);
	function ids(open: boolean, items: string[]) {
		const { nodes } = build(<div>
			{open && <div key="menu" />}
			<div key="fixed">{open && <span key="first">a</span>}<span>b</span></div>
			{items.map(item => <span key={item}>{item}</span>)}
			<span>last</span>
		</div>);
		return Object.fromEntries(Array.from(nodes, ([id, { element }]) =>
			[element.key ?? String(element.props.children), id]));
	}
	const first = ids(true, ["x", "y"]);
	const second = ids(false, ["z", "y", "x"]);
	for (const name of ["fixed", "b", "x", "y", "last"]) expect(second[name]).toBe(first[name]!);
	expect(Object.values(first)).not.toContain(second.z);
	// A removed element starts anew when it returns.
	expect(ids(true, []).menu).toBeGreaterThan(second.z!);
});

test("mistakes in the tree are reported", () => {
	const build = createTreeBuilder(styles);
	expect(() => build(<div>{["a", "b"].map(() => <div key="same" />)}</div>)).toThrow('have the key "same"');
	expect(() => build(<div>loose<div /></div>)).toThrow('Put the text "loose"');
	const unknown = { ["class"]: "p-1 " + "m-1" };
	expect(() => build(<div {...unknown} />)).toThrow('"p-1 m-1" was not compiled');
});

test("a view that throws changes no IDs", () => {
	const build = createTreeBuilder(styles);
	const unknown = { ["class"]: "p-1 " + "m-1" };
	const view = (broken: boolean) => <div>
		<div><span>alone</span></div>
		{["x", "y"].map(key => <div key={key}><span>{key}</span></div>)}
		<div {...broken ? unknown : {}} />
	</div>;
	const ids = Array.from(build(view(false)).nodes.keys());
	expect(() => build(view(true))).toThrow("was not compiled");
	expect(Array.from(build(view(false)).nodes.keys())).toEqual(ids);
});

test("hover covers the topmost element and its ancestors, within clips and rounded corners", () => {
	const { ui, fill } = open(() => <div>
		<div key="card" class="relative w-16 h-16 bg-black hover:bg-white">
			<div key="dot" class="size-8 rounded-full bg-black hover:bg-white" />
			<div key="cover" class="absolute left-4 top-0 size-8 bg-red-500" />
			<div class="absolute left-0 top-12 w-10 h-4 overflow-hidden">
				<div key="clipped" class="shrink-0 w-16 h-8 bg-black hover:bg-white" />
			</div>
		</div>
	</div>);
	const at = (x: number, y: number) => {
		ui.pointer("move", { x, y });
		return ["card", "dot", "clipped"].filter(key => fill(key) === white);
	};
	expect(at(8, 16)).toEqual(["card", "dot"]);
	expect(at(1, 1)).toEqual(["card"]);
	expect(at(20, 16)).toEqual(["card"]);
	expect(at(20, 56)).toEqual(["card", "clipped"]);
	expect(at(50, 56)).toEqual(["card"]);
	expect(at(80, 16)).toEqual([]);
	at(8, 16);
	ui.pointer("cancel", { x: 8, y: 16 });
	expect(fill("dot")).toBe(black);
});

test("a press belongs to one element until release", () => {
	const log: string[] = [];
	const { ui, fill } = open(() => <div>
		<button key="a" class="size-10 bg-black hover:bg-white active:bg-red-500" onPress={() => log.push("a")}><span>x</span></button>
		<button key="b" class="size-10 bg-black hover:bg-white active:bg-red-500" onPress={() => log.push("b")} />
		<button key="off" disabled class="size-5 bg-black active:bg-red-500 disabled:bg-white" onPress={() => log.push("off")} />
	</div>);
	const a = { x: 5, y: 5 }, b = { x: 45, y: 5 }, off = { x: 85, y: 5 };
	ui.pointer("down", a);
	expect([fill("a"), fill("b")]).toEqual([red, black]);
	ui.pointer("move", b);
	expect([fill("a"), fill("b")]).toEqual([red, black]);
	ui.pointer("up", b);
	expect([fill("a"), fill("b"), log]).toEqual([black, white, []]);
	ui.pointer("down", b);
	ui.pointer("move", a);
	ui.pointer("move", b);
	ui.pointer("up", b);
	expect(log).toEqual(["b"]);
	ui.pointer("down", off);
	expect(fill("off")).toBe(white);
	ui.pointer("up", off);
	expect(log).toEqual(["b"]);
});

test("a drag reports the content area and continues outside the element", () => {
	const log: DragPoint[] = [];
	const { ui } = open(() => <div><div class="w-16 h-8 px-2 border-2" onDrag={at => log.push(at)} /></div>);
	ui.pointer("move", { x: 30, y: 10 });
	ui.pointer("down", { x: 30, y: 10 });
	ui.pointer("move", { x: 200, y: -5 });
	ui.pointer("up", { x: 10, y: 2 });
	ui.pointer("move", { x: 30, y: 10 });
	const area = { width: 44, height: 28 };
	expect(log).toEqual([{ x: 20, y: 8, ...area }, { x: 190, y: -7, ...area }, { x: 0, y: 0, ...area }]);
});

test("input sees changes made since the last frame", () => {
	const state = { open: true, log: "" };
	const { ui, fill } = open(() => <div>
		{state.open && <button class="size-10" onPress={() => { state.open = false; }} />}
		<button key="next" class="size-10 bg-black hover:bg-white" onPress={() => { state.log += "next"; }} />
	</div>);
	const at = { x: 5, y: 5 };
	for (const action of ["down", "up"] as const) ui.pointer(action, at);
	expect(state).toEqual({ open: false, log: "" });
	// The next button has moved under the resting pointer.
	expect(fill("next")).toBe(white);
	state.open = true;
	ui.update();
	ui.pointer("down", at);
	state.open = false;
	ui.update();
	ui.pointer("up", at);
	expect(state).toEqual({ open: false, log: "" });
});

test("a frame is due only after an update or a visible reaction to input", () => {
	const { ui, frame } = open(() => <div><button class="size-10" onPress={() => {}} /><div class="size-10" /></div>);
	const due = (act: () => void) => {
		act();
		const { dirty } = ui;
		frame();
		return dirty;
	};
	expect(ui.dirty).toBe(false);
	expect(due(() => ui.pointer("move", { x: 5, y: 5 }))).toBe(true);
	expect(due(() => ui.pointer("move", { x: 6, y: 6 }))).toBe(false);
	expect(due(() => ui.wheel({ x: 5, y: 5 }, { x: 0, y: 9 }))).toBe(false);
	expect(due(() => ui.pointer("down", { x: 6, y: 6 }))).toBe(true);
	expect(due(() => ui.pointer("up", { x: 6, y: 6 }))).toBe(true);
	expect(due(() => ui.update())).toBe(true);
});

test("the wheel scrolls the innermost list that can move and the offset survives updates", () => {
	let rows = 4;
	const { ui, box, frame } = open(() => <div>
		<div key="outer" class="flex-col size-20 overflow-scroll">
			<div key="inner" class="flex-col shrink-0 h-16 overflow-scroll">
				{Array.from({ length: rows }, () => <div class="shrink-0 h-8" />)}
			</div>
			<div class="shrink-0 h-16" />
		</div>
	</div>);
	const wheel = (y: number): Point["y"][] => {
		ui.wheel({ x: 5, y: 5 }, { x: 0, y });
		frame();
		return [box("inner").scroll.y, box("outer").scroll.y];
	};
	expect(wheel(50)).toEqual([50, 0]);
	expect(wheel(50)).toEqual([64, 0]);
	expect(wheel(20)).toEqual([64, 20]);
	expect(wheel(-100)).toEqual([0, 20]);
	wheel(60);
	rows = 3;
	ui.update();
	frame();
	expect(box("inner").scroll.y).toBe(32);
	expect(wheel(-1)).toEqual([31, 20]);
});
