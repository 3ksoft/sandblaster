import type { CompiledStyles, Style, StyleDeclaration, StyleState, ThemeColor } from "../schema/style.js";

// This entry point has no runtime imports. The compiler checks the combinations
// before emitting the artifact, so changing state never parses classes.
export function resolveStyle(
	data: CompiledStyles,
	index: number,
	state: StyleState = {},
	theme = 0,
): Style {
	const entry = data.styles[index];
	const table = data.themes[theme];
	if (!entry || !table) throw new RangeError("Invalid GUI style or theme index");
	const colors = table;
	const result: Style = {};
	let bold: boolean | undefined;
	let italic: boolean | undefined;

	function color(value: ThemeColor) {
		if (typeof value === "number") return value;
		const packed = colors[value.token];
		if (packed === undefined) throw new RangeError("Invalid GUI color token");
		return packed;
	}

	function apply(declaration: StyleDeclaration) {
		const { padding, background, borderColor, textColor, bold: b, italic: i, ...fields } = declaration;
		Object.assign(result, fields);
		if (padding) {
			const sides = result.padding ??= [0, 0, 0, 0];
			for (let n = 0; n < 4; n++) {
				const value = padding[n];
				if (value != null) sides[n] = value;
			}
		}
		if (background !== undefined) result.background = color(background);
		if (borderColor !== undefined) result.borderColor = color(borderColor);
		if (textColor !== undefined) result.textColor = color(textColor);
		bold = b ?? bold;
		italic = i ?? italic;
	}

	apply(entry.base);
	if (state.hover && entry.hover) apply(entry.hover);
	if (state.focus && entry.focus) apply(entry.focus);
	if (state.active && entry.active) apply(entry.active);
	if (state.disabled && entry.disabled) apply(entry.disabled);
	if (bold !== undefined || italic !== undefined) {
		const faces = data.faces;
		result.font = bold ? (italic ? faces.boldItalic : faces.bold) : (italic ? faces.italic : faces.regular);
	}
	return result;
}
