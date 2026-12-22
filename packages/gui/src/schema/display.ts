import { scope } from "@schema-pop/schema";
import { $geometry } from "./geometry.js";
import { $style } from "./style.js";

export const $display = scope({
	...$geometry.import(),
	...$style.import(),

	// Original glyph index in the run's font. x and y locate the baseline origin.
	PositionedGlyph: { "+": "reject", glyph: "Index", x: "number", y: "number" },

	"#Command": { clip: "Clip" },
	DrawRect: {
		"...": "Command",
		"+": "reject",
		kind: "'rect'",
		rect: "Rect",
		fill: "Color",
		radii: "Radii",
		"border?": "Border",
	},
	DrawText: {
		"...": "Command",
		"+": "reject",
		kind: "'text'",
		style: "TextStyle",
		glyphs: "PositionedGlyph[]",
	},

	// Rect and text colors already include opacity. Images and shaders apply it when drawn.
	"#Surface": { "...": "Command", rect: "Rect", opacity: "Opacity" },
	DrawImage: { "...": "Surface", "+": "reject", kind: "'image'", image: "Index" },
	DrawShader: { "...": "Surface", "+": "reject", kind: "'shader'", slot: "Index" },

	DrawCommand: "DrawRect | DrawText | DrawImage | DrawShader",
	// Paint order is array order, including overlays.
	DisplayList: "DrawCommand[]",
});

export const {
	PositionedGlyph, DrawRect, DrawText, DrawImage, DrawShader, DrawCommand, DisplayList,
} = $display.export();

export type PositionedGlyph = typeof PositionedGlyph.infer;
export type DrawRect = typeof DrawRect.infer;
export type DrawText = typeof DrawText.infer;
export type DrawImage = typeof DrawImage.infer;
export type DrawShader = typeof DrawShader.infer;
export type DrawCommand = typeof DrawCommand.infer;
export type DisplayList = typeof DisplayList.infer;
