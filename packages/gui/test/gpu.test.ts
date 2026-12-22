import { expect, test } from "bun:test";
import { scope, wgsl } from "@schema-pop/schema";
import { Sandblaster } from "../../../src";
import { $gpu } from "../src/schema/gpu.js";

// The second scope is how an application, and shaders/link.ts, adds the records to its own.
for (const [name, $] of [
	["$gpu", $gpu],
	["a scope with $gpu.export()", scope({ ...wgsl.import(), ...$gpu.export() })],
] as const) {
	test(`the Sandblaster linker preserves instance offsets and array strides in ${name}`, () => {
		const engine = Sandblaster.create($);
		engine.buffer(engine.type("GuiRectInstance"), { count: 2 });
		engine.buffer(engine.type("GuiGlyphInstance"), { count: 2 });
		const layouts = engine.link().buffers.map(buffer => {
			const record = buffer.plan.types[0]!;
			if (record.kind !== "struct") throw Error("Expected a struct");
			return [record.paddedSize, ...record.fields.map(field => field.offset)];
		});
		expect(layouts).toEqual([
			[80, 0, 16, 32, 48, 64, 68, 72],
			[64, 0, 8, 12, 16, 32, 48],
		]);
	});
}
