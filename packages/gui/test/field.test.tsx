/** @jsxImportSource #gui */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { collectClasses } from "../src/compiler/collect.js";
import { compileSheet } from "../src/compiler/index.js";
import type { Element, KeyInput, TextRun } from "../src/index.js";
import { DisplayList } from "../src/schema/index.js";
import { editKey, type Edit } from "../src/view/field.js";
import { createTreeBuilder } from "../src/view/tree.js";
import { Ui, type UiOptions } from "../src/view/index.js";

const styles = compileSheet(collectClasses(readFileSync(import.meta.path, "utf8"), import.meta.path));

// Every character is as wide as the font size. The font has no "€".
function text(source: string, size: number): TextRun {
	if (source.includes("€")) throw Error("Unsupported character: €");
	const items = Array.from(source, (char, i) => ({
		id: char.charCodeAt(0), x: i * size, y: size, offsetX: 0, offsetY: 0, start: i, advance: size,
	}));
	const width = source.length * size;
	return { width, height: size, lines: [{ width, items }] };
}

function key(name: string, more: Partial<KeyInput> = {}): KeyInput {
	const code = name === " " ? "Space" : name.length === 1 ? "Key" + name.toUpperCase() : name;
	return { code, key: name, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, repeat: false, ...more };
}

function open(view: () => Element, options: Partial<UiOptions> = {}) {
	const ui = new Ui({ view, styles, text, ...options });
	const frame = () => DisplayList.assert(ui.frame({ width: 200, height: 100 }));
	frame();
	// The text of the focused field with the selection in brackets or the caret as a bar, or else
	// the text of the whole view.
	const shown = () => {
		const list = frame();
		const mark = list.find(c => c.kind === "rect" && (c.fill === 0x3b82f680 || c.rect.width === 1));
		if (mark?.kind !== "rect") return list.map(c => c.kind === "text" ? String.fromCharCode(...c.glyphs.map(g => g.glyph)) : "").join("");
		const { x, width } = mark.rect;
		const run = list.find(c => c.kind === "text" && Bun.deepEquals(c.clip, mark.clip));
		const glyphs = run?.kind === "text" ? run.glyphs : [];
		const part = (from: number, to: number) => String.fromCharCode(...glyphs.filter(g => g.x >= from && g.x < to).map(g => g.glyph));
		const middle = width === 1 ? "|" : `[${part(x, x + width)}]`;
		return part(-Infinity, x) + middle + part(width === 1 ? x : x + width, Infinity);
	};
	// Like a host: the character of a key follows as text.
	const press = (...names: string[]) => names.map(name => {
		const taken = ui.key(key(name));
		if (name.length === 1) ui.text(name);
		return taken;
	}).at(-1);
	const click = (x: number, y = 10) => {
		ui.pointer("down", { x, y });
		ui.pointer("up", { x, y });
	};
	return { ui, frame, shown, press, click };
}

test("keys move the caret, extend the selection and delete", () => {
	// "|" is the caret and "^" the other end of the selection.
	function edit(before: string, name: string, more: Partial<KeyInput> = {}) {
		const plain = before.replace(/[|^]/g, "");
		const caret = before.replace("^", "").indexOf("|"), anchor = before.replace("|", "").indexOf("^");
		const from: Edit = { text: plain, base: plain, caret, anchor: anchor < 0 ? caret : anchor };
		const next = editKey(from, key(name, more));
		if (!next) return null;
		const marks = [[next.caret, "|"], ...(next.anchor === next.caret ? [] : [[next.anchor, "^"]])] as [number, string][];
		return marks.sort((a, b) => b[0] - a[0]).reduce((s, [at, mark]) => s.slice(0, at) + mark + s.slice(at), next.text);
	}
	const shiftKey = true, ctrlKey = true, metaKey = true;
	expect(edit("a|b", "ArrowLeft")).toBe("|ab");
	expect(edit("|ab", "ArrowLeft")).toBe("|ab");
	expect(edit("ab|", "ArrowRight")).toBe("ab|");
	expect(edit("a^bc|d", "ArrowLeft")).toBe("a|bcd");
	expect(edit("a|bc^d", "ArrowRight")).toBe("abc|d");
	expect(edit("a^b|c", "ArrowRight", { shiftKey })).toBe("a^bc|");
	expect(edit("a^b|c", "ArrowLeft", { shiftKey })).toBe("a|bc");
	expect(edit("ab|c", "Home", { shiftKey })).toBe("|ab^c");
	expect(edit("a|bc", "End")).toBe("abc|");
	expect(edit("one two| x", "ArrowLeft", { ctrlKey })).toBe("one |two x");
	expect(edit("one| two x", "ArrowRight", { ctrlKey })).toBe("one |two x");
	expect(edit("one |two", "ArrowRight", { metaKey })).toBe("one two|");
	expect(edit("ab|c", "Backspace")).toBe("a|c");
	expect(edit("ab|c", "Delete")).toBe("ab|");
	expect(edit("|ab", "Backspace")).toBe("|ab");
	expect(edit("a^bc|d", "Delete")).toBe("a|d");
	expect(edit("one two|", "Backspace", { ctrlKey })).toBe("one |");
	expect(edit("ab|c", "a", { ctrlKey })).toBe("^abc|");
	expect(edit("ab|c", "c", { ctrlKey })).toBeNull();
	expect(edit("ab|c", "ArrowUp")).toBeNull();
	// "z" with a combining dot is one letter.
	expect(edit("az\u0307|b", "ArrowLeft")).toBe("a|z\u0307b");
	expect(edit("a|z\u0307b", "ArrowRight")).toBe("az\u0307|b");
	expect(edit("az\u0307|b", "Backspace")).toBe("a|b");
});

test("the first click selects everything, the next ones place the caret and a drag selects", () => {
	const { ui, shown, click, press } = open(() => <div class="items-start">
		<input class="w-32 h-5 px-2 text-xs" value="abcdef" />
	</div>);
	expect(shown()).toBe("abcdef");
	click(33);
	expect(shown()).toBe("[abcdef]");
	click(33);
	expect(shown()).toBe("ab|cdef");
	click(31);
	expect(shown()).toBe("ab|cdef");
	click(27);
	expect(shown()).toBe("ab|cdef");
	click(25);
	expect(shown()).toBe("a|bcdef");
	click(500);
	click(3);
	expect(shown()).toBe("[abcdef]");
	ui.pointer("down", { x: 20, y: 10 });
	ui.pointer("move", { x: 56, y: 90 });
	expect(shown()).toBe("a[bcd]ef");
	ui.pointer("move", { x: 20, y: 10 });
	expect(shown()).toBe("a|bcdef");
	ui.pointer("move", { x: -50, y: 10 });
	ui.pointer("up", { x: -50, y: 10 });
	ui.pointer("move", { x: 56, y: 10 });
	expect(shown()).toBe("[a]bcdef");
	press("X");
	expect(shown()).toBe("X|bcdef");
});

test("a press that gives focus can also begin a selection", () => {
	const { ui, shown } = open(() => <div class="items-start"><input class="w-32 h-5 px-2 text-xs" value="abcdef" /></div>);
	ui.pointer("down", { x: 20, y: 10 });
	expect(shown()).toBe("[abcdef]");
	ui.pointer("move", { x: 44, y: 10 });
	expect(shown()).toBe("a[bc]def");
});

test("Enter and leaving the field commit an edited text, Escape restores the old one", () => {
	const log: string[] = [];
	const state = { size: 5 };
	const { shown, click, press } = open(() => <div class="items-start">
		<input class="w-32 h-5 px-2 text-xs" value={String(state.size)} onCommit={typed => {
			log.push(typed);
			if (Number(typed) > 0) state.size = Number(typed);
		}} />
		<button class="size-5" onPress={() => log.push("press " + state.size)} />
	</div>);
	click(10);
	press("1", "2", "0", "Backspace");
	expect(shown()).toBe("12|");
	press("Enter");
	expect([shown(), log.splice(0)]).toEqual(["[12]", ["12"]]);
	press("Enter");
	expect(log).toEqual([]);
	press("x", "Enter");
	expect([shown(), log.splice(0)]).toEqual(["[12]", ["x"]]);
	press("7", "Escape");
	expect([shown(), log]).toEqual(["[12]", []]);
	// The button already sees the text committed by the press on it.
	press("7");
	click(140);
	expect([shown(), log.splice(0)]).toEqual(["7", ["7", "press 7"]]);
	click(10);
	press("8", "Tab");
	expect([shown(), log]).toEqual(["8", ["8"]]);
});

test("onChange gets each edit and the application decides what stays", () => {
	const state = { filter: "" };
	const log: string[] = [];
	const { shown, click, press } = open(() => <div class="items-start">
		<input class="w-32 h-5 px-2 text-xs" value={state.filter} placeholder="find"
			onChange={typed => {
				log.push(typed);
				state.filter = typed.toUpperCase().slice(0, 3);
			}} />
	</div>);
	expect(shown()).toBe("find");
	click(10);
	expect(shown()).toBe("|find");
	press("a", "b");
	expect([shown(), log.splice(0)]).toEqual(["AB|", ["a", "Ab"]]);
	press("ArrowLeft", "c", "d");
	expect([shown(), log.splice(0)]).toEqual(["ACD|", ["AcB", "ACdB"]]);
	press("End", "ArrowLeft");
	expect(log).toEqual([]);
	press("Escape");
	expect([shown(), state.filter]).toEqual(["|find", ""]);
});

test("onKey of a field comes before editing", () => {
	const state = { count: 5 };
	const { shown, click, press } = open(() => <div class="items-start">
		<input class="w-32 h-5 px-2 text-xs" value={String(state.count)} onChange={typed => { state.count = Number(typed); }}
			onKey={({ key: name }) => {
				if (name !== "ArrowUp") return false;
				state.count++;
				return true;
			}} />
	</div>);
	click(10);
	press("ArrowUp", "ArrowUp");
	expect(state.count).toBe(7);
	press("End", "1");
	expect([shown(), state.count]).toEqual(["71|", 71]);
});

test("a long text scrolls to keep the caret visible and returns to the start afterwards", () => {
	const { ui, frame, shown, click, press } = open(() => <div class="items-start overflow-scroll">
		<input class="w-16 h-5 px-2 text-xs" value="abcdefgh" />
	</div>);
	const scroll = () => {
		frame();
		return ui.boxes[1]!.scroll.x;
	};
	const caret = () => frame().findLast(c => c.kind === "rect")!;
	expect(scroll()).toBe(0);
	// The text is 96 wide in a content area of 48, and does not make the parent scroll.
	expect(ui.boxes[0]!.contentSize.width).toBe(200);
	click(10);
	expect(scroll()).toBe(48);
	press("ArrowRight");
	expect(scroll()).toBe(48);
	// The caret at the end stays inside of the clip.
	expect(caret()).toMatchObject({ rect: { x: 55, width: 1 }, clip: { rect: { x: 8, width: 48 } } });
	press("ArrowLeft", "ArrowLeft", "ArrowLeft", "ArrowLeft");
	expect(scroll()).toBe(48);
	press("ArrowLeft");
	expect(scroll()).toBe(36);
	press("Home");
	expect(scroll()).toBe(0);
	press("End", "Backspace", "Backspace");
	expect(scroll()).toBe(24);
	click(150, 80);
	expect([scroll(), shown()]).toEqual([0, "abcdefgh"]);
});

test("typing moves no other element and the text stays in the middle of the field", () => {
	const { ui, frame, click, press } = open(() => <div class="items-start">
		<input class="grow h-9 px-2 text-xs text-right" value="1" />
		<div class="w-10 h-5" />
	</div>);
	const glyphs = () => frame().flatMap(c => c.kind === "text" ? c.glyphs.map(g => [g.x, g.y]) : []);
	expect(ui.boxes.map(b => b.rect.width)).toEqual([200, 160, 40]);
	expect(glyphs()).toEqual([[140, 24]]);
	click(10);
	press(..."123456789012345678");
	frame();
	expect(ui.boxes.map(b => b.rect.width)).toEqual([200, 160, 40]);
	press("Escape");
	expect(glyphs()).toEqual([[140, 24]]);
});

test("a character missing in the font is not typed", () => {
	const { ui, shown, click, press } = open(() => <div class="items-start"><input class="w-32 h-5 px-2 text-xs" value="5" /></div>);
	click(10);
	expect(press("€")).toBe(true);
	expect(shown()).toBe("[5]");
	// A pasted text loses only what does not fit.
	ui.text("10 €\r\nz\u0307");
	expect(shown()).toBe("10 ż|");
});

test("the text of a key that did something else does not reach the field", () => {
	const state = { asking: false, log: "" };
	const { ui, shown, click, press } = open(() => <div class="items-start">
		{state.asking && <input class="w-32 h-5 px-2 text-xs" autofocus value="" onKey={({ key: name }) => name === "+"} />}
		<button class="size-5" />
	</div>, { shortcuts: { KeyN: () => { state.asking = true; } } });
	const n = key("n");
	ui.key(n);
	expect([ui.text("n"), shown()]).toEqual([true, "|"]);
	// Also when the key is held down.
	ui.key({ ...n, repeat: true });
	ui.text("n");
	expect(shown()).toBe("|");
	press("n", "+", "o");
	expect(shown()).toBe("no|");
	// An input method sends no key, and its text is not lost after such a key.
	ui.key(key("+"));
	ui.compose("´");
	ui.text("é");
	expect(shown()).toBe("noé|");
	ui.key(key("+"));
	click(100);
	ui.text("!");
	expect(shown()).toBe("noé!|");
});

test("a composition shows underlined at the caret until the input method finishes it", () => {
	const log: string[] = [];
	const state = { name: "abcd" };
	const { ui, frame, shown, click, press } = open(() => <div class="items-start">
		<input class="w-32 h-5 px-2 text-xs" value={state.name} onChange={typed => {
			log.push(typed);
			state.name = typed;
		}} />
	</div>);
	expect([ui.compose("x"), ui.text("x")]).toEqual([false, false]);
	click(10);
	press("End", "ArrowLeft");
	ui.key(key("ArrowLeft", { shiftKey: true }));
	expect(shown()).toBe("ab[c]d");
	expect(ui.compose("nih", 2)).toBe(true);
	const line = () => frame().find(c => c.kind === "rect" && c.rect.height === 1);
	expect(line()).toMatchObject({ rect: { x: 8 + 24, y: 15, width: 36 } });
	expect(ui.editing).toMatchObject({ caret: { x: 8 + 48, y: 4, width: 1, height: 12 }, selected: "c" });
	expect(log).toEqual([]);
	// It replaces the selection only when it is finished.
	ui.compose("");
	expect([shown(), line()]).toEqual(["ab[c]d", undefined]);
	ui.compose("ni");
	ui.text("ń");
	expect([shown(), line(), log.splice(0)]).toEqual(["abń|d", undefined, ["abńd"]]);
	// Leaving the field drops it.
	ui.compose("ni");
	ui.blur();
	expect([shown(), ui.editing, log]).toEqual(["abńd", null, []]);
});

test("the clipboard gets the selection and cutting removes it", () => {
	const log: string[] = [];
	const { ui, shown, click, press } = open(() => <div class="items-start">
		<input class="w-32 h-5 px-2 text-xs" value="abcd" onCommit={typed => log.push(typed)} />
	</div>);
	expect([ui.copy(), ui.cut()]).toEqual([null, null]);
	click(10);
	expect([ui.copy(), ui.editing?.selected, shown()]).toEqual(["abcd", "abcd", "[abcd]"]);
	press("Home");
	expect([ui.copy(), ui.cut(), shown()]).toEqual([null, null, "|abcd"]);
	ui.key(key("ArrowRight", { shiftKey: true }));
	expect([ui.cut(), shown()]).toEqual(["a", "|bcd"]);
	press("End");
	ui.text("a");
	ui.blur();
	expect([log, ui.editing]).toEqual([["bcda"], null]);
});

test("the cursor is a text cursor over a field and belongs to the game beside the UI", () => {
	const state = { disabled: false };
	const { ui, click } = open(() => <div class="items-start">
		<input class="w-16 h-5 px-2 text-xs" value="1" disabled={state.disabled} />
		<button class="size-5" onPress={() => {}} />
	</div>, { input: "overlay" });
	const at = (x: number, y = 10) => {
		ui.pointer("move", { x, y });
		return ui.cursor;
	};
	expect(ui.cursor).toBeNull();
	expect([at(10), at(70), at(150), at(10, 90)]).toEqual(["text", "default", null, null]);
	// During a press it stays with the pressed element.
	ui.pointer("down", { x: 10, y: 10 });
	expect([at(150), at(70)]).toEqual(["text", "text"]);
	ui.pointer("up", { x: 150, y: 10 });
	expect(ui.cursor).toBeNull();
	state.disabled = true;
	ui.update();
	expect(at(10)).toBe("default");
	click(150);
	ui.pointer("cancel", { x: 0, y: 0 });
	expect(ui.cursor).toBeNull();
});

test("a frame without changes returns the same list", () => {
	const { ui, frame, click } = open(() => <div class="items-start"><input class="w-16 h-5 px-2 text-xs" value="1" /></div>);
	const first = frame();
	expect(frame()).toBe(first);
	click(10);
	const second = frame();
	expect(second).not.toBe(first);
	expect(ui.frame({ width: 100, height: 100 })).not.toBe(second);
});

test("over a game a field holds the keyboard until Enter, Escape or a press elsewhere", () => {
	const log: string[] = [];
	const { ui, shown, click, press } = open(() => <div class="items-start">
		<input class="w-16 h-5 px-2 text-xs" value="1" onCommit={typed => log.push(typed)} />
		<input class="w-16 h-5 px-2 text-xs" value="2" onCommit={typed => log.push(typed)} />
	</div>, { input: "overlay", shortcuts: { KeyT: () => log.push("shortcut") } });
	expect(press("a")).toBe(false);
	click(10);
	// A letter with a shortcut is typed, and a space does not press anything.
	expect(press("t", " ")).toBe(true);
	expect([shown(), log]).toEqual(["t |", []]);
	press("Tab");
	expect([shown(), log.splice(0)]).toEqual(["[2]", ["t "]]);
	expect(press("3", "Enter")).toBe(true);
	expect([log.splice(0), press("a")]).toEqual([["3"], false]);
	click(10);
	expect(press("3", "Escape")).toBe(true);
	expect([log, press("a")]).toEqual([[], false]);
	click(10);
	press("4");
	expect(ui.pointer("down", { x: 100, y: 90 })).toBe(false);
	ui.pointer("up", { x: 100, y: 90 });
	expect([log.splice(0), press("a")]).toEqual([["4"], false]);
	press("t");
	expect(log).toEqual(["shortcut"]);
});

test("a field that is disabled or removed during editing loses the text without a commit", () => {
	const log: string[] = [];
	const state = { disabled: false, open: true };
	const { ui, shown, click, press } = open(() => <div class="items-start">
		{state.open && <input class="w-32 h-5 px-2 text-xs" value="old" disabled={state.disabled} onCommit={typed => log.push(typed)} />}
	</div>);
	click(10);
	press("x");
	state.disabled = true;
	ui.update();
	expect(shown()).toBe("old");
	click(10);
	expect(shown()).toBe("old");
	state.disabled = false;
	ui.update();
	click(10);
	press("x");
	state.open = false;
	ui.update();
	expect(shown()).toBe("");
	press("y", "Enter");
	expect(log).toEqual([]);
});

test("an element that takes focus on its own commits the text typed elsewhere", () => {
	const state = { name: "old", asking: false };
	const { ui, shown, click, press } = open(() => <div class="items-start">
		<input class="w-16 h-5 px-2 text-xs" value={state.name} onCommit={typed => { state.name = typed; }} />
		{state.asking && <input class="w-32 h-5 px-2 text-xs" autofocus value={state.name + "!"} />}
	</div>);
	click(10);
	press("n", "e", "w");
	state.asking = true;
	ui.update();
	expect([shown(), state.name]).toEqual(["[new!]", "new"]);
	press("Escape", "x");
	expect([shown(), state.name]).toEqual(["x|", "new"]);
});

test("a field cannot have children", () => {
	const build = createTreeBuilder(styles);
	expect(() => build(<input value="5">6</input>)).toThrow('The field "5" cannot have children');
});
