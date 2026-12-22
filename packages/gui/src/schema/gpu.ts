import { scope, wgsl } from "@schema-pop/schema";

// Records as they lie in GPU buffers. Rect vectors are (x, y, width, height).
//
// To add them to another engine scope, spread $gpu.export() next to wgsl.import().
// $gpu.import() makes the names private, and an anonymous record is laid out
// alphabetically instead of in the declared order.
export const $gpu = scope({
	...wgsl.import(),

	// Clip data is resolved per instance.
	GuiRectInstance: {
		rect: "vec4f",
		radii: "vec4f",
		clipRect: "vec4f",
		clipRadii: "vec4f",
		fill: "u32",
		borderColor: "u32",
		borderWidth: "f32",
	},
	// origin is the baseline position. glyph is a slot in the shared glyph table.
	GuiGlyphInstance: {
		origin: "vec2f",
		size: "f32",
		color: "u32",
		clipRect: "vec4f",
		clipRadii: "vec4f",
		glyph: "u32",
	},
	// Outline of one glyph. The bases rebase the font's own indices, because the
	// curves and bands of all fonts are stored one after another.
	GuiGlyph: {
		bounds: "vec4f", // left, bottom, right, top in em
		header: "u32",
		bandBase: "u32",
		curveBase: "u32",
		bandCount: "u32",
	},
	GuiCurve: { ab: "vec4f", c: "vec2f" },
	// Logical size and size in device pixels of the area being drawn.
	GuiView: { size: "vec2f", pixels: "vec2f" },
});

export const { GuiRectInstance, GuiGlyphInstance, GuiGlyph, GuiCurve, GuiView } = $gpu.export();

export type GuiRectInstance = typeof GuiRectInstance.infer;
export type GuiGlyphInstance = typeof GuiGlyphInstance.infer;
export type GuiGlyph = typeof GuiGlyph.infer;
export type GuiCurve = typeof GuiCurve.infer;
export type GuiView = typeof GuiView.infer;
