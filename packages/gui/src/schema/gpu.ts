import { scope, wgsl } from "@schema-pop/schema";
import { Uint32 } from "./geometry.js";

// Rect vectors are (x, y, width, height). Clip data is resolved per instance.
const clip = { clipRect: "vec4f", clipRadii: "vec4f" } as const;
export const guiGpu = scope({
	...wgsl.import(),
	GuiRectInstance: {
		rect: "vec4f",
		radii: "vec4f",
		...clip,
		fill: "u32",
		borderColor: "u32",
		borderWidth: "f32",
	},
	GuiGlyphInstance: {
		origin: "vec2f",
		size: "f32",
		color: "u32",
		...clip,
		font: "u32",
		glyph: "u32",
	},
});

// Keep binary metadata on the scope's WGSL aliases. The standalone validators
// also enforce integer values, since wgsl.u32 itself checks only the range.
const records = guiGpu.export();
export const GuiRectInstance = records.GuiRectInstance.narrow(r =>
	Uint32.allows(r.fill) && Uint32.allows(r.borderColor)
);
export const GuiGlyphInstance = records.GuiGlyphInstance.narrow(g =>
	Uint32.allows(g.color) && Uint32.allows(g.font) && Uint32.allows(g.glyph)
);
export type GuiRectInstance = typeof GuiRectInstance.infer;
export type GuiGlyphInstance = typeof GuiGlyphInstance.infer;
