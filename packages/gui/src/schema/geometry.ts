import { type } from "arktype";

export const Uint32 = type("0 <= number.integer <= 4294967295");
export type Uint32 = typeof Uint32.infer;

export const Index = Uint32;
export type Index = typeof Index.infer;

// All geometry is in logical pixels. Only the renderer applies the device pixel ratio.
export const Length = type("number >= 0");
export type Length = typeof Length.infer;

export const Point = type({ "+": "reject", x: "number", y: "number" });
export type Point = typeof Point.infer;

export const Size = type({ "+": "reject", width: Length, height: Length });
export type Size = typeof Size.infer;

export const Rect = type({
	"+": "reject",
	x: "number",
	y: "number",
	width: Length,
	height: Length,
});
export type Rect = typeof Rect.infer;

// Clockwise from top left. Insets start at the top.
export const Radii = type([Length, Length, Length, Length]);
export type Radii = typeof Radii.infer;

export const Insets = type([Length, Length, Length, Length]);
export type Insets = typeof Insets.infer;

export const Clip = type({ "+": "reject", rect: Rect, radii: Radii });
export type Clip = typeof Clip.infer;
