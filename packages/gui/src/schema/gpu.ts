import { scope, wgsl } from "@schema-pop/schema";
import { Uint32 } from "./geometry.js";

// Rect vectors are (x, y, width, height). Clip data is resolved per instance.
const clip = { clipRect: "vec4f", clipRadii: "vec4f" } as const;

// Spread these definitions into an application scope together with wgsl.import().
// guiGpu.import() would lose the names and the declared field order, and with it
// the memory layout.
export const guiRecords = {
	GuiRectInstance: {
		rect: "vec4f",
		radii: "vec4f",
		...clip,
		fill: "u32",
		borderColor: "u32",
		borderWidth: "f32",
	},
	// origin is the baseline position. glyph is a slot in the shared glyph table.
	GuiGlyphInstance: {
		origin: "vec2f",
		size: "f32",
		color: "u32",
		...clip,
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
} as const;
export const guiGpu = scope({ ...wgsl.import(), ...guiRecords });

// Keep binary metadata on the scope's WGSL aliases. The standalone validators
// also enforce integer values, since wgsl.u32 itself checks only the range.
const records = guiGpu.export();
export const GuiRectInstance = records.GuiRectInstance.narrow(r =>
	Uint32.allows(r.fill) && Uint32.allows(r.borderColor)
);
export const GuiGlyphInstance = records.GuiGlyphInstance.narrow(g =>
	Uint32.allows(g.color) && Uint32.allows(g.glyph)
);
export type GuiRectInstance = typeof GuiRectInstance.infer;
export type GuiGlyphInstance = typeof GuiGlyphInstance.infer;
