import { expect, test } from "bun:test";
import { compileStyles } from "../src/compiler/index.js";
import { palette } from "../src/compiler/scales.js";
import { CompiledLayout, CompiledStyles, Style } from "../src/schema/index.js";
import { resolveStyle } from "../src/style/resolve.js";

test("the button from the design compiles to logical pixels and packed RGBA", () => {
	const data = compileStyles(["px-4 py-2 bg-blue-500 hover:bg-blue-400 rounded-lg"]);
	expect(data.indices).toEqual([0]);
	expect(resolveStyle(data, 0)).toEqual({
		padding: [8, 16, 8, 16], background: 0x3b82f6ff, radii: [8, 8, 8, 8],
	});
	expect(resolveStyle(data, 0, { hover: true }).background).toBe(0x60a5faff);
});

test("layout classes and state patches resolve without mutating the artifact", () => {
	const data = compileStyles([
		"flex flex-col items-center justify-between grow shrink-0 gap-1.5 w-full h-fit min-w-4 max-w-80 " +
		"absolute -top-2 right-px overflow-scroll p-4 px-2 hover:pl-0 focus:py-px active:pr-3",
	]);
	const before = JSON.stringify(data);
	const resolved = resolveStyle(data, 0, { focus: true, active: true, hover: true });
	expect(resolved).toEqual({
		display: "flex", direction: "column", align: "center", justify: "between",
		grow: 1, shrink: 0, gap: 6, width: "full", height: "content", minWidth: 16, maxWidth: 320,
		position: "absolute", top: -8, right: 1, overflow: "scroll", padding: [1, 12, 1, 0],
	});
	expect(resolveStyle(data, 0).padding).toEqual([16, 8, 16, 8]);
	expect(JSON.stringify(data)).toBe(before);
});

test("order-independent state priority, font selection and zero values", () => {
	const data = compileStyles([
		"disabled:bg-transparent active:bg-black focus:bg-red-500 hover:bg-white text-sm font-bold " +
		"focus:italic disabled:font-normal disabled:opacity-0 active:border-0 border rounded-full",
	], undefined, { regular: 10, bold: 20, italic: 30, boldItalic: 40 });
	expect(resolveStyle(data, 0)).toMatchObject({ fontSize: 14, font: 20, borderWidth: 1, radii: [9999,9999,9999,9999] });
	expect(resolveStyle(data, 0, { focus: true, hover: true })).toMatchObject({ font: 40, background: 0xef4444ff });
	expect(resolveStyle(data, 0, { active: true, focus: true })).toMatchObject({ background: 255, borderWidth: 0 });
	expect(resolveStyle(data, 0, { active: true, disabled: true, focus: true })).toMatchObject({
		background: 0, font: 30, opacity: 0,
	});
});

test("numeric theme tables survive JSON and share token slots without baking names", () => {
	const data = compileStyles(["bg-surface text-primary border-primary hover:text-surface", "bg-surface"], [
		{ surface: "zinc-950", primary: "white" },
		{ primary: 0x12345678, surface: "transparent" },
	]);
	const json = JSON.stringify(data);
	expect(json).not.toContain("surface");
	expect(json).not.toContain("zinc");
	const read = CompiledStyles.assert(JSON.parse(json));
	expect(read.themes).toEqual([[0x09090bff, 0xffffffff], [0, 0x12345678]]);
	expect(resolveStyle(read, 0, {}, 1)).toEqual({ background: 0, textColor: 0x12345678, borderColor: 0x12345678 });
	expect(resolveStyle(read, 0, { hover: true }, 0).textColor).toBe(0x09090bff);
	expect(CompiledStyles.allows({ ...read, indices: [99] })).toBe(false);
	expect(CompiledStyles.allows({ ...read, themes: [[]] })).toBe(false);
	expect(() => resolveStyle(read, 0, {}, 2)).toThrow();
});

test("equivalent entries share an index, preserving the original input order", () => {
	const data = compileStyles(["", "p-2 flex", " flex  py-2\npx-2 ", "hidden", ""]);
	expect(data.indices).toEqual([0, 1, 1, 2, 0]);
	expect(data.styles).toHaveLength(3);
	expect(resolveStyle(data, 1)).toEqual({ display: "flex", padding: [8,8,8,8] });
});

test("a serialized panel validates the node references against the deduplicated styles", () => {
	const compiled = compileStyles(["bg-surface", "bg-surface"]);
	const node = { kind: "text", id: 8, style: compiled.indices[1], text: "Reset" };
	const data = { compiled, root: 8, nodes: [node] };
	const panel = CompiledLayout.assert(JSON.parse(JSON.stringify(data)));
	expect(resolveStyle(panel.compiled, panel.nodes[0]!.style).background).toBe(0x09090bff);
	expect(CompiledLayout.allows({ ...data, nodes: [{ ...node, style: 1 }] })).toBe(false);
});

test("every fixed palette color resolves in all three roles", () => {
	expect(Object.keys(palette)).toHaveLength(245);
	const names = Object.keys(palette);
	const table = compileStyles(names.map(name => `bg-${name} text-${name} border-${name}`));
	names.forEach((name, i) => {
		const value = palette[name]!;
		const style = resolveStyle(table, table.indices[i]!);
		expect(Style.allows(style)).toBe(true);
		expect(style).toEqual({ background: value, textColor: value, borderColor: value });
	});
});

test("typos, unsupported values, missing tokens and conflicting bounds fail at build time", () => {
	for (const bad of ["gpa-4", "w-[137px]", "md:flex", "p-13", "hover:focus:hidden", "text-blu-500",
		"bg-#fff", "gap-constructor", "opacity-101", "hover:", "grid", "focus:scale-90"]) {
		expect(() => compileStyles(["flex", bad])).toThrow(`classes[1] "${bad}"`);
	}
	expect(() => compileStyles(["hover:min-w-8 active:max-w-4"])).toThrow();
	expect(() => compileStyles(["text-primary"], [{ primary: "black" }, {}])).toThrow("theme 1");
});
