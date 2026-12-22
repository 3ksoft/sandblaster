import { scope } from "@schema-pop/schema";

// All geometry is in logical pixels. Only the renderer applies the device pixel ratio.
// Every object rejects unknown keys itself: a spread ("...") does not inherit "+".
export const $geometry = scope({
	Uint32: "0 <= number.integer <= 4294967295",
	Index: "Uint32",
	Length: "number >= 0",

	Point: { "+": "reject", x: "number", y: "number" },
	Size: { "+": "reject", width: "Length", height: "Length" },
	Rect: { "+": "reject", x: "number", y: "number", width: "Length", height: "Length" },

	// Clockwise from top left.
	Radii: ["Length", "Length", "Length", "Length"],
	// Top, right, bottom, left.
	Insets: ["Length", "Length", "Length", "Length"],

	Clip: { "+": "reject", rect: "Rect", radii: "Radii" },
});

export const { Uint32, Index, Length, Point, Size, Rect, Radii, Insets, Clip } = $geometry.export();

export type Uint32 = typeof Uint32.infer;
export type Index = typeof Index.infer;
export type Length = typeof Length.infer;
export type Point = typeof Point.infer;
export type Size = typeof Size.infer;
export type Rect = typeof Rect.infer;
export type Radii = typeof Radii.infer;
export type Insets = typeof Insets.infer;
export type Clip = typeof Clip.infer;
