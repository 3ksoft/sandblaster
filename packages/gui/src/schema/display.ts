import { type } from "arktype";
import { Clip, Index, Radii, Rect } from "./geometry.js";
import { Border, Color, TextStyle } from "./style.js";

// Original glyph index in the run's font. x and y locate the baseline origin.
export const PositionedGlyph = type({
	"+": "reject",
	glyph: Index,
	x: "number",
	y: "number",
});
export type PositionedGlyph = typeof PositionedGlyph.infer;

const command = { "+": "reject", clip: Clip } as const;
export const DrawRect = type({
	...command,
	kind: "'rect'",
	rect: Rect,
	fill: Color,
	radii: Radii,
	"border?": Border,
});
export type DrawRect = typeof DrawRect.infer;

export const DrawText = type({
	...command,
	kind: "'text'",
	style: TextStyle,
	glyphs: PositionedGlyph.array(),
});
export type DrawText = typeof DrawText.infer;

// Rect and text colors already include opacity. Images and shaders apply it when drawn.
const surface = { ...command, rect: Rect, opacity: "0 <= number <= 1" } as const;
export const DrawImage = type({ ...surface, kind: "'image'", image: Index });
export type DrawImage = typeof DrawImage.infer;

export const DrawShader = type({ ...surface, kind: "'shader'", slot: Index });
export type DrawShader = typeof DrawShader.infer;

export const DrawCommand = type.or(DrawRect, DrawText, DrawImage, DrawShader);
export type DrawCommand = typeof DrawCommand.infer;

// Paint order is array order, including overlays.
export const DisplayList = DrawCommand.array();
export type DisplayList = typeof DisplayList.infer;
