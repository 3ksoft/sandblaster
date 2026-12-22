import { tableWords } from "./shaders.generated.js";

// The parts of a compiled font that drawing needs. `data` holds the curves
// (curveFloats f32 values, eight per curve) followed by the u32 bands.
export interface FontSource {
	info: {
		glyphs: Record<number, { bounds: number[]; base: number }>;
		bandCount: number;
		curveFloats: number;
	};
	data: ArrayBuffer;
}

export interface PackedFonts {
	curves: Float32Array<ArrayBuffer>;
	bands: Uint32Array<ArrayBuffer>;
	table: ArrayBuffer;
	// Per font, glyph index to table slot. Glyphs without an outline have none.
	slots: Map<number, number>[];
}

// Joins fonts into one set of buffers, so text in any font shares a draw.
// The order of the fonts is the order of font indices in styles.
export function packFonts(fonts: readonly FontSource[]): PackedFonts {
	const parts = fonts.map(({ info,data }) => ({
		info,
		curves: new Float32Array(data,0,info.curveFloats),
		bands: new Uint32Array(data,info.curveFloats*4),
	}));
	const curves = new Float32Array(parts.reduce((n,p) => n+p.curves.length,0));
	const bands = new Uint32Array(parts.reduce((n,p) => n+p.bands.length,0));
	const outlined = parts.map(({ info }) =>
		Object.entries(info.glyphs).filter(([,glyph]) => glyph.bounds.length));
	const table = new ArrayBuffer(outlined.reduce((n,list) => n+list.length,0)*tableWords.stride*4);
	const floats = new Float32Array(table), words = new Uint32Array(table);
	let curveBase = 0, bandBase = 0, slot = 0;
	const slots = parts.map((part,i) => {
		curves.set(part.curves,curveBase*8);
		bands.set(part.bands,bandBase);
		const map = new Map<number, number>();
		for (const [id,glyph] of outlined[i]!) {
			const at = slot*tableWords.stride;
			floats.set(glyph.bounds,at+tableWords.bounds);
			words[at+tableWords.header] = glyph.base+bandBase;
			words[at+tableWords.bandBase] = bandBase;
			words[at+tableWords.curveBase] = curveBase;
			words[at+tableWords.bandCount] = part.info.bandCount;
			map.set(Number(id),slot++);
		}
		curveBase += part.curves.length/8;
		bandBase += part.bands.length;
		return map;
	});
	return { curves,bands,table,slots };
}
