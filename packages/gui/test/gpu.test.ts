import { expect, test } from "bun:test";
import { Sandblaster } from "../../../src";
import { guiGpu, GuiGlyphInstance } from "../src/schema/gpu.js";

test("the public instance validator also checks integer indices", () => {
	const instance: GuiGlyphInstance = {
		origin: [0, 0], size: 12, color: 0xffffffff, font: 0, glyph: 7,
		clipRect: [0, 0, 100, 100], clipRadii: [0, 0, 0, 0],
	};
	expect(GuiGlyphInstance.allows(instance)).toBe(true);
	expect(GuiGlyphInstance.allows({ ...instance, glyph: 1.5 })).toBe(false);
});

test("the Sandblaster linker preserves instance offsets and array strides", () => {
	const engine = Sandblaster.create(guiGpu);
	engine.buffer(engine.type("GuiRectInstance"), { count: 2 });
	engine.buffer(engine.type("GuiGlyphInstance"), { count: 2 });
	const layouts = engine.link().buffers.map(buffer => {
		const record = buffer.plan.types[0]!;
		if (record.kind !== "struct") throw Error("Expected a struct");
		return [record.paddedSize, ...record.fields.map(field => field.offset)];
	});
	expect(layouts).toEqual([
		[80, 0, 16, 32, 48, 64, 68, 72],
		[64, 0, 8, 12, 16, 32, 48, 52],
	]);
});
