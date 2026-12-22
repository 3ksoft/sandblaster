import {
	CompiledStyles, FontFaces, Style, StyleEntry, Theme, type StyleSheet, type ThemeColor,
} from "../schema/style.js";
import { resolveStyle } from "../style/resolve.js";
import { palette } from "./scales.js";
import { applyUtility } from "./utilities.js";

export const defaultTheme: Theme = {
	surface: "zinc-950", primary: "zinc-100", muted: "zinc-500", accent: "blue-500",
};

function variant(name: string) {
	switch (name) {
		case "hover": case "focus": case "active": case "disabled": return name;
		default: throw new Error("Unsupported variant");
	}
}

function parseClasses(classes: string, color: (key: string) => ThemeColor): StyleEntry {
	const entry: StyleEntry = { base: {} };
	for (const token of classes.trim().split(/\s+/)) {
		if (!token) continue;
		try {
			const colon = token.indexOf(":");
			const layer = colon < 0 ? "base" : variant(token.slice(0, colon));
			applyUtility(entry[layer] ??= {}, token.slice(colon + 1), color);
		} catch (error) {
			throw new Error(`${error instanceof Error ? error.message : error} in "${token}"`);
		}
	}
	return StyleEntry.assert(entry);
}

// Only combinations of variants present in the entry need checking.
function validateCombinations(data: CompiledStyles, index: number) {
	const entry = data.styles[index]!;
	const states = ["hover", "focus", "active", "disabled"] as const;
	const keys = states.filter(key => entry[key]);
	for (let mask = 0; mask < 1 << keys.length; mask++) {
		const state = Object.fromEntries(keys.map((key, bit) => [key, !!(mask & (1 << bit))]));
		Style.assert(resolveStyle(data, index, state));
	}
}

export function compileStyles(
	classes: readonly string[],
	themes: readonly Theme[] = [defaultTheme],
	faces: FontFaces = { regular: 0, bold: 1, italic: 2, boldItalic: 3 },
): CompiledStyles {
	if (!themes.length) throw new Error("At least one theme is required");
	for (const theme of themes) Theme.assert(theme);
	const result: CompiledStyles = {
		indices: [], styles: [], themes: themes.map(() => []), faces: FontFaces.assert(faces),
	};
	const tokens = new Map<string, number>();
	function color(name: string): ThemeColor {
		if (Object.hasOwn(palette, name)) return palette[name]!;
		if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name)) throw new Error("Invalid color name");
		const existing = tokens.get(name);
		if (existing !== undefined) return { token: existing };
		const token = tokens.size;
		themes.forEach((theme, i) => {
			const value = Object.hasOwn(theme, name) ? theme[name] : undefined;
			const packed = typeof value === "string" && Object.hasOwn(palette, value) ? palette[value] : value;
			if (typeof packed !== "number") throw new Error(`Unknown color "${name}" in theme ${i}`);
			result.themes[i]!.push(packed);
		});
		tokens.set(name, token);
		return { token };
	}

	const seen = new Map<string, number>();
	classes.forEach((source, i) => {
		try {
			const entry = parseClasses(source, color);
			const key = JSON.stringify(entry, (_, value) =>
				value && typeof value === "object" && !Array.isArray(value)
					? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
					: value
			);
			let index = seen.get(key);
			if (index === undefined) {
				index = result.styles.length;
				result.styles.push(entry);
				validateCombinations(result, index);
				seen.set(key, index);
			}
			result.indices.push(index);
		} catch (error) {
			throw new Error(`classes[${i}] "${source}": ${String(error)}`);
		}
	});
	return CompiledStyles.assert(result);
}

// Styles of a UI, looked up by class string. The empty string serves elements without a class.
export function compileSheet(classes: readonly string[], themes?: readonly Theme[], faces?: FontFaces): StyleSheet {
	const unique = Array.from(new Set(["", ...classes]));
	return { classes: unique, compiled: compileStyles(unique, themes, faces) };
}
