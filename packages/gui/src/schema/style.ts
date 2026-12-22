import { type } from "arktype";
import { Index, Insets, Length, Radii, Uint32 } from "./geometry.js";

// Packed 0xRRGGBBAA, before premultiplication.
export const Color = Uint32;
export type Color = typeof Color.infer;

export const Dimension = Length.or("'content' | 'full'");
export type Dimension = typeof Dimension.infer;

export const Border = type({ "+": "reject", width: Length, color: Color });
export type Border = typeof Border.infer;

// A font index selects a concrete compiled face, including its weight and slant.
export const TextStyle = type({
	"+": "reject",
	font: Index,
	size: "number > 0",
	color: Color,
});
export type TextStyle = typeof TextStyle.infer;

const styleFields = {
	"+": "reject",
	"display?": "'flex' | 'none'",
	"direction?": "'row' | 'column'",
	"align?": "'start' | 'center' | 'end' | 'stretch'",
	"justify?": "'start' | 'center' | 'end' | 'between'",
	"grow?": "number >= 0",
	"shrink?": "number >= 0",
	"gap?": Length,
	"padding?": Insets,
	"width?": Dimension,
	"height?": Dimension,
	"minWidth?": Length,
	"maxWidth?": Length,
	"minHeight?": Length,
	"maxHeight?": Length,
	"position?": "'relative' | 'absolute'",
	"top?": "number",
	"right?": "number",
	"bottom?": "number",
	"left?": "number",
	"overflow?": "'visible' | 'hidden' | 'scroll'",
	"background?": Color,
	"borderWidth?": Length,
	"borderColor?": Color,
	"radii?": Radii,
	"opacity?": "0 <= number <= 1",
	"font?": Index,
	"fontSize?": "number > 0",
	"textAlign?": "'left' | 'center' | 'right'",
	"textColor?": Color,
} as const;

const concrete = type(styleFields);
function validBounds(s: Pick<typeof concrete.infer, "minWidth" | "maxWidth" | "minHeight" | "maxHeight">) {
	return (s.minWidth === undefined || s.maxWidth === undefined || s.minWidth <= s.maxWidth) &&
		(s.minHeight === undefined || s.maxHeight === undefined || s.minHeight <= s.maxHeight);
}
export const Style = concrete.narrow(validBounds);
export type Style = typeof Style.infer;

// Partial overrides retain untouched padding sides and defer theme selection.
export const ThemeColor = Color.or({ "+": "reject", token: Index });
export type ThemeColor = typeof ThemeColor.infer;
const side = Length.or("null");
export const StyleDeclaration = type({
	...styleFields,
	"padding?": [side, side, side, side],
	"background?": ThemeColor,
	"borderColor?": ThemeColor,
	"textColor?": ThemeColor,
	"bold?": "boolean",
	"italic?": "boolean",
}).narrow(validBounds);
export type StyleDeclaration = typeof StyleDeclaration.infer;

export const StyleEntry = type({
	"+": "reject",
	base: StyleDeclaration,
	"hover?": StyleDeclaration,
	"active?": StyleDeclaration,
	"focus?": StyleDeclaration,
	"disabled?": StyleDeclaration,
});
export type StyleEntry = typeof StyleEntry.infer;

export const StyleTable = StyleEntry.array();
export type StyleTable = typeof StyleTable.infer;

export const StyleState = type({
	"+": "reject",
	"hover?": "boolean",
	"focus?": "boolean",
	"active?": "boolean",
	"disabled?": "boolean",
});
export type StyleState = typeof StyleState.infer;

export const Theme = type({ "[string]": Color.or("string") });
export type Theme = typeof Theme.infer;

export const FontFaces = type({
	"+": "reject", regular: Index, bold: Index, italic: Index, boldItalic: Index,
});
export type FontFaces = typeof FontFaces.infer;

export const CompiledStyles = type({
	"+": "reject",
	indices: Index.array(),
	styles: StyleTable,
	themes: Color.array().array(),
	faces: FontFaces,
}).narrow((data, ctx) => {
	if (data.indices.some(i => i >= data.styles.length)) return ctx.mustBe("a table with valid style indices");
	const count = data.themes[0]?.length;
	if (count === undefined || data.themes.some(t => t.length !== count))
		return ctx.mustBe("one or more themes with matching token counts");
	for (const entry of data.styles) {
		for (const layer of Object.values(entry)) {
			for (const color of [layer.background, layer.textColor, layer.borderColor]) {
				if (typeof color === "object" && color.token >= count)
					return ctx.mustBe("a table with valid color token indices");
			}
		}
	}
	return true;
});
export type CompiledStyles = typeof CompiledStyles.infer;
