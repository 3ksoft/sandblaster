import { scope } from "@schema-pop/schema";
import { $geometry } from "./geometry.js";

type Bounds = { minWidth?: number; maxWidth?: number; minHeight?: number; maxHeight?: number };
function validBounds(s: Bounds) {
	return (s.minWidth === undefined || s.maxWidth === undefined || s.minWidth <= s.maxWidth) &&
		(s.minHeight === undefined || s.maxHeight === undefined || s.minHeight <= s.maxHeight);
}

export const $style = scope({
	...$geometry.import(),

	// Packed 0xRRGGBBAA, before premultiplication.
	Color: "Uint32",
	// A theme color is chosen when the style is resolved, by its index in the theme.
	ThemeColor: "Color | ColorToken",
	ColorToken: { "+": "reject", token: "Index" },
	Opacity: "0 <= number <= 1",
	Dimension: "Length | 'content' | 'full'",

	Border: { "+": "reject", width: "Length", color: "Color" },
	// A font index selects a concrete compiled face, including its weight and slant.
	TextStyle: { "+": "reject", font: "Index", size: "number > 0", color: "Color" },

	// What a declaration and a resolved style have in common.
	"#StyleFields": {
		"display?": "'flex' | 'none'",
		"direction?": "'row' | 'column'",
		"align?": "'start' | 'center' | 'end' | 'stretch'",
		"justify?": "'start' | 'center' | 'end' | 'between'",
		"grow?": "number >= 0",
		"shrink?": "number >= 0",
		"gap?": "Length",
		"width?": "Dimension",
		"height?": "Dimension",
		"minWidth?": "Length",
		"maxWidth?": "Length",
		"minHeight?": "Length",
		"maxHeight?": "Length",
		"position?": "'relative' | 'absolute'",
		"top?": "number",
		"right?": "number",
		"bottom?": "number",
		"left?": "number",
		"overflow?": "'visible' | 'hidden' | 'scroll'",
		"borderWidth?": "Length",
		// Drawn around the box. It takes no space, so it can mark focus without moving anything.
		"ringWidth?": "Length",
		"radii?": "Radii",
		"opacity?": "Opacity",
		"font?": "Index",
		"fontSize?": "number > 0",
		"textAlign?": "'left' | 'center' | 'right'",
		"nowrap?": "boolean",
	},

	// One layer as written. It keeps untouched padding sides (null) and theme colors open.
	StyleDeclaration: [{
		"...": "StyleFields",
		"+": "reject",
		"padding?": ["Length | null", "Length | null", "Length | null", "Length | null"],
		"background?": "ThemeColor",
		"borderColor?": "ThemeColor",
		"ringColor?": "ThemeColor",
		"textColor?": "ThemeColor",
		"bold?": "boolean",
		"italic?": "boolean",
	}, ":", validBounds],

	// All layers merged for one state and theme.
	Style: [{
		"...": "StyleFields",
		"+": "reject",
		"padding?": "Insets",
		"background?": "Color",
		"borderColor?": "Color",
		"ringColor?": "Color",
		"textColor?": "Color",
	}, ":", validBounds],

	StyleEntry: {
		"+": "reject",
		base: "StyleDeclaration",
		"hover?": "StyleDeclaration",
		"active?": "StyleDeclaration",
		"focus?": "StyleDeclaration",
		"disabled?": "StyleDeclaration",
	},
	StyleTable: "StyleEntry[]",
	StyleState: {
		"+": "reject",
		"hover?": "boolean",
		"focus?": "boolean",
		"active?": "boolean",
		"disabled?": "boolean",
	},

	Theme: "Record<string, Color | string>",
	FontFaces: { "+": "reject", regular: "Index", bold: "Index", italic: "Index", boldItalic: "Index" },

	CompiledStyles: [{
		"+": "reject",
		indices: "Index[]",
		styles: "StyleTable",
		themes: "Color[][]",
		faces: "FontFaces",
	}, ":", (data, ctx) => {
		if (data.indices.some(i => i >= data.styles.length)) return ctx.mustBe("a table with valid style indices");
		const count = data.themes[0]?.length;
		if (count === undefined || data.themes.some(t => t.length !== count))
			return ctx.mustBe("one or more themes with matching token counts");
		for (const entry of data.styles) {
			for (const layer of Object.values(entry)) {
				// scriptc checks programs with JSX without exactOptionalPropertyTypes.
				for (const color of [layer?.background, layer?.textColor, layer?.borderColor, layer?.ringColor]) {
					if (typeof color === "object" && color.token >= count)
						return ctx.mustBe("a table with valid color token indices");
				}
			}
		}
		return true;
	}],

	// The styles of an application. classes[i] is the source of compiled.indices[i].
	StyleSheet: [{ "+": "reject", classes: "string[]", compiled: "CompiledStyles" }, ":",
		({ classes, compiled }, ctx) => classes.length === compiled.indices.length ||
			ctx.mustBe("a sheet with one index per class string")],
});

export const {
	Color, ThemeColor, ColorToken, Opacity, Dimension, Border, TextStyle, StyleDeclaration, Style,
	StyleEntry, StyleTable, StyleState, Theme, FontFaces, CompiledStyles, StyleSheet,
} = $style.export();

export type Color = typeof Color.infer;
export type ThemeColor = typeof ThemeColor.infer;
export type ColorToken = typeof ColorToken.infer;
export type Opacity = typeof Opacity.infer;
export type Dimension = typeof Dimension.infer;
export type Border = typeof Border.infer;
export type TextStyle = typeof TextStyle.infer;
export type StyleDeclaration = typeof StyleDeclaration.infer;
export type Style = typeof Style.infer;
export type StyleEntry = typeof StyleEntry.infer;
export type StyleTable = typeof StyleTable.infer;
export type StyleState = typeof StyleState.infer;
export type Theme = typeof Theme.infer;
export type FontFaces = typeof FontFaces.infer;
export type CompiledStyles = typeof CompiledStyles.infer;
export type StyleSheet = typeof StyleSheet.infer;
