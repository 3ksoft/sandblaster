import { parse, type Font } from "opentype.js";
import { Compiler, contours } from "./compiler";
import type { FontInfo } from "./font";

// opentype.js 1.3.4 exposes the parsed lookup lists but omits their TS declarations.
interface Lookup {
	lookupType: number;
	subtables: { posFormat: number; valueFormat1: number; valueFormat2: number }[];
}
interface Positioning {
	getKerningTables(script: string): Lookup[] | undefined;
	getKerningValue(tables: Lookup[], left: number, right: number): number;
}

function bakePairs(font: Font, ids: number[]) {
	const { position, tables } = font as Font & {
		position: Positioning;
		tables: { gpos?: { lookups: Lookup[] } };
	};
	const lookups = position.getKerningTables("latn") ?? [];
	if (tables.gpos?.lookups.some(l => l.lookupType === 9))
		throw Error("GPOS extension lookups require a different font compiler");
	for (const lookup of lookups) {
		for (const sub of lookup.subtables) {
			if (![1,2].includes(sub.posFormat) || sub.valueFormat1 !== 4 || sub.valueFormat2 !== 0)
				throw Error("Only horizontal GPOS PairPos xAdvance is supported");
		}
	}
	const pairs: FontInfo["pairs"] = {};
	if (!lookups.length && !Object.keys(font.kerningPairs).length) return pairs;
	// Each lookup contributes at most one matching subtable. Never add kern to GPOS.
	const lists = lookups.map(lookup => [lookup]);
	for (const left of ids) {
		const row: number[] = [];
		for (const right of ids) {
			let delta = 0;
			if (lists.length) {
				for (const list of lists) delta += position.getKerningValue(list,left,right);
			} else delta = font.kerningPairs[left + "," + right] ?? 0;
			if (delta) row.push(right,delta);
		}
		if (row.length) pairs[left] = row;
	}
	return pairs;
}

export function bakeFont(bytes: ArrayBuffer) {
	const font = parse(bytes);
	const units = font.unitsPerEm;
	const compiler = new Compiler();
	const glyphs: FontInfo["glyphs"] = {};
	const cmap: FontInfo["cmap"] = {};
	const paths: Record<string,string> = {};
	const chars = Array.from({ length:0x180-32 },(_,i) => i+32).filter(code => code < 127 || code >= 160)
		.map(code => String.fromCharCode(code));
	// The check mark is for the GUI.
	for (const char of [...chars,"✓"]) {
		const glyph = font.charToGlyph(char);
		if (!glyph.index) continue;
		cmap[char] = glyph.index;
		paths[char] = glyph.path.toPathData(3);
		if (glyphs[glyph.index]) continue;
		const path = contours(glyph.path.commands,units);
		glyphs[glyph.index] = compiler.append(path,glyph.advanceWidth! / units);
	}
	const ids = Object.keys(glyphs).map(Number).sort((a,b) => a-b);
	const tables = font.tables as unknown as { hhea: { lineGap: number }; os2?: { sCapHeight?: number } };
	const info: FontInfo = {
		glyphs, cmap, pairs: bakePairs(font,ids), units,
		ascent: font.ascender/units, descent: font.descender/units,
		lineGap: tables.hhea.lineGap/units,
		capHeight: (tables.os2?.sCapHeight ?? 0)/units || glyphs[cmap.H!]!.bounds[3]!,
		bandCount: compiler.bandCount, curveFloats: compiler.curves.length,
	};
	return { info, paths, compiler };
}
