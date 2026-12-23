import type { CompiledStyles, Style, StyleDeclaration, StyleState, ThemeColor } from "../schema/style.js";

function color(colors: readonly number[], value: ThemeColor): number {
	if (typeof value === "number") return value;
	const packed = colors[value.token];
	if (packed === undefined) throw new RangeError("Invalid GUI color token");
	return packed;
}

function apply(result: Style, colors: readonly number[], d: StyleDeclaration) {
	if (d.display !== undefined) result.display = d.display;
	if (d.direction !== undefined) result.direction = d.direction;
	if (d.align !== undefined) result.align = d.align;
	if (d.justify !== undefined) result.justify = d.justify;
	if (d.grow !== undefined) result.grow = d.grow;
	if (d.shrink !== undefined) result.shrink = d.shrink;
	if (d.gap !== undefined) result.gap = d.gap;
	if (d.width !== undefined) result.width = d.width;
	if (d.height !== undefined) result.height = d.height;
	if (d.minWidth !== undefined) result.minWidth = d.minWidth;
	if (d.maxWidth !== undefined) result.maxWidth = d.maxWidth;
	if (d.minHeight !== undefined) result.minHeight = d.minHeight;
	if (d.maxHeight !== undefined) result.maxHeight = d.maxHeight;
	if (d.position !== undefined) result.position = d.position;
	if (d.top !== undefined) result.top = d.top;
	if (d.right !== undefined) result.right = d.right;
	if (d.bottom !== undefined) result.bottom = d.bottom;
	if (d.left !== undefined) result.left = d.left;
	if (d.overflow !== undefined) result.overflow = d.overflow;
	if (d.borderWidth !== undefined) result.borderWidth = d.borderWidth;
	if (d.ringWidth !== undefined) result.ringWidth = d.ringWidth;
	if (d.radii !== undefined) result.radii = d.radii;
	if (d.opacity !== undefined) result.opacity = d.opacity;
	if (d.font !== undefined) result.font = d.font;
	if (d.fontSize !== undefined) result.fontSize = d.fontSize;
	if (d.textAlign !== undefined) result.textAlign = d.textAlign;
	if (d.nowrap !== undefined) result.nowrap = d.nowrap;
	if (d.padding) {
		const prev = result.padding;
		result.padding = [
			d.padding[0] ?? (prev ? prev[0] : 0),
			d.padding[1] ?? (prev ? prev[1] : 0),
			d.padding[2] ?? (prev ? prev[2] : 0),
			d.padding[3] ?? (prev ? prev[3] : 0),
		];
	}
	if (d.background !== undefined) result.background = color(colors, d.background);
	if (d.borderColor !== undefined) result.borderColor = color(colors, d.borderColor);
	if (d.ringColor !== undefined) result.ringColor = color(colors, d.ringColor);
	if (d.textColor !== undefined) result.textColor = color(colors, d.textColor);
}

// This entry point has no runtime imports. The compiler checks the combinations
// before emitting the artifact, so changing state never parses classes.
export function resolveStyle(
	data: CompiledStyles,
	index: number,
	state?: StyleState,
	theme = 0,
): Style {
	const entry = data.styles[index];
	const colors = data.themes[theme];
	if (!entry || !colors) throw new RangeError("Invalid GUI style or theme index");
	const result: Style = {};
	let bold = entry.base.bold;
	let italic = entry.base.italic;
	apply(result, colors, entry.base);
	if (state) {
		if (state.hover && entry.hover) {
			apply(result, colors, entry.hover);
			if (entry.hover.bold !== undefined) bold = entry.hover.bold;
			if (entry.hover.italic !== undefined) italic = entry.hover.italic;
		}
		if (state.focus && entry.focus) {
			apply(result, colors, entry.focus);
			if (entry.focus.bold !== undefined) bold = entry.focus.bold;
			if (entry.focus.italic !== undefined) italic = entry.focus.italic;
		}
		if (state.active && entry.active) {
			apply(result, colors, entry.active);
			if (entry.active.bold !== undefined) bold = entry.active.bold;
			if (entry.active.italic !== undefined) italic = entry.active.italic;
		}
		if (state.disabled && entry.disabled) {
			apply(result, colors, entry.disabled);
			if (entry.disabled.bold !== undefined) bold = entry.disabled.bold;
			if (entry.disabled.italic !== undefined) italic = entry.disabled.italic;
		}
	}
	if (bold !== undefined || italic !== undefined) {
		const faces = data.faces;
		result.font = bold ? (italic ? faces.boldItalic : faces.bold) : (italic ? faces.italic : faces.regular);
	}
	return result;
}

export interface ResolvedStyle {
	display: "flex" | "none" | undefined;
	direction: "row" | "column" | undefined;
	isColumn: boolean;
	align: "start" | "center" | "end" | "stretch";
	justify: "start" | "center" | "end" | "between" | undefined;
	grow: number;
	shrink: number;
	gap: number;
	width: number | "content" | "full" | undefined;
	height: number | "content" | "full" | undefined;
	minWidth: number;
	maxWidth: number;
	minHeight: number;
	maxHeight: number;
	position: "relative" | "absolute" | undefined;
	top: number | undefined;
	right: number | undefined;
	bottom: number | undefined;
	left: number | undefined;
	overflow: "visible" | "hidden" | "scroll" | undefined;
	borderWidth: number;
	ringWidth: number;
	radii: [number, number, number, number] | undefined;
	opacity: number;
	font: number | undefined;
	fontSize: number;
	textAlign: "left" | "center" | "right" | undefined;
	nowrap: boolean;
	padding: [number, number, number, number] | undefined;
	insetT: number;
	insetR: number;
	insetB: number;
	insetL: number;
	background: number;
	borderColor: number | undefined;
	ringColor: number | undefined;
	textColor: number | undefined;
}

function toResolved(s: Style): ResolvedStyle {
	const bw = s.borderWidth ?? 0;
	const pad = s.padding;
	return {
		display: s.display,
		direction: s.direction,
		isColumn: s.direction === "column",
		align: s.align ?? "stretch",
		justify: s.justify,
		grow: s.grow ?? 0,
		shrink: s.shrink ?? 1,
		gap: s.gap ?? 0,
		width: s.width,
		height: s.height,
		minWidth: s.minWidth ?? 0,
		maxWidth: s.maxWidth ?? Infinity,
		minHeight: s.minHeight ?? 0,
		maxHeight: s.maxHeight ?? Infinity,
		position: s.position,
		top: s.top,
		right: s.right,
		bottom: s.bottom,
		left: s.left,
		overflow: s.overflow,
		borderWidth: bw,
		ringWidth: s.ringWidth ?? 0,
		radii: s.radii,
		opacity: s.opacity ?? 1,
		font: s.font,
		fontSize: s.fontSize ?? 16,
		textAlign: s.textAlign,
		nowrap: s.nowrap ?? false,
		padding: pad,
		insetT: (pad ? pad[0] : 0) + bw,
		insetR: (pad ? pad[1] : 0) + bw,
		insetB: (pad ? pad[2] : 0) + bw,
		insetL: (pad ? pad[3] : 0) + bw,
		background: s.background ?? 0,
		borderColor: s.borderColor,
		ringColor: s.ringColor,
		textColor: s.textColor,
	};
}

export type StyleResolver = (index: number, state?: StyleState, theme?: number) => ResolvedStyle;

// Caches monomorphic resolved styles per (theme, style index, effective state mask).
// Returned objects are shared and must not be mutated by callers.
export function createStyleResolver(data: CompiledStyles): StyleResolver {
	const baseByTheme: ((ResolvedStyle | undefined)[] | undefined)[] = [];
	const stateByTheme: ((ResolvedStyle | undefined)[] | undefined)[] = [];
	const styleCount = data.styles.length;

	return function resolve(index: number, state?: StyleState, theme = 0): ResolvedStyle {
		const entry = data.styles[index];
		if (!entry || !data.themes[theme]) throw new RangeError("Invalid GUI style or theme index");
		let mask = 0;
		if (state) {
			if (state.hover && entry.hover) mask |= 1;
			if (state.focus && entry.focus) mask |= 2;
			if (state.active && entry.active) mask |= 4;
			if (state.disabled && entry.disabled) mask |= 8;
		}
		if (mask === 0) {
			let cache = baseByTheme[theme];
			if (!cache) {
				cache = new Array<ResolvedStyle | undefined>(styleCount);
				baseByTheme[theme] = cache;
			}
			let style = cache[index];
			if (!style) {
				style = toResolved(resolveStyle(data, index, undefined, theme));
				cache[index] = style;
			}
			return style;
		}
		let cache = stateByTheme[theme];
		if (!cache) {
			cache = new Array<ResolvedStyle | undefined>(styleCount * 16);
			stateByTheme[theme] = cache;
		}
		const slot = (index << 4) | mask;
		let style = cache[slot];
		if (!style) {
			style = toResolved(resolveStyle(data, index, state, theme));
			cache[slot] = style;
		}
		return style;
	};
}
