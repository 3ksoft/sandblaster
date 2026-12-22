export interface Glyph {
	advance: number;
	bounds: number[]; // left, bottom, right, top in em
	base: number; // first horizontal band header
}

export interface FontInfo {
	glyphs: Record<number, Glyph>;
	cmap: Record<string, number>;
	pairs: Record<number, number[]>; // sorted [right glyph id, adjustment in font units, ...]
	units: number;
	ascent: number;
	descent: number;
	lineGap: number;
	capHeight: number;
	bandCount: number;
	curveFloats: number;
}

export function snapScale(scale: number, capHeight: number, mode: string) {
	const snapped = Math.max(1, Math.round(scale * capHeight)) / capHeight;
	return {
		x: mode === "uniform" ? snapped : scale,
		y: mode === "none" ? scale : snapped,
	};
}

export function kerning(font: FontInfo, left: number, right: number) {
	const row = font.pairs[left];
	if (!row) return 0;
	let lo = 0, hi = row.length/2;
	while (lo < hi) {
		const mid = (lo+hi) >>> 1;
		const id = row[mid*2]!;
		if (id === right) return row[mid*2+1]! / font.units;
		if (id < right) lo = mid+1;
		else hi = mid;
	}
	return 0;
}

