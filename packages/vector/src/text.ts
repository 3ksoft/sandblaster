import { kerning, type FontInfo, type Glyph } from "./font";

interface Cluster {
	char: string;
	id: number;
	glyph: Glyph;
	start: number;
	end: number;
	advance: number;
	offsetX: number;
	offsetY: number;
}

export interface Shaper {
	shape(font: FontInfo, text: string, start: number): Cluster[];
	pair(font: FontInfo, left: number, right: number): number;
}

export const latin: Shaper = {
	pair: kerning,
	shape(font, text, base) {
		const clusters: Cluster[] = [];
		// Preserve source UTF-16 offsets when NFC composes a Polish accent.
		for (let i = 0; i < text.length;) {
			const start = i++;
			const code = text.charCodeAt(start);
			let char: string;
			if (i < text.length && text.charCodeAt(i) >= 0x300 && text.charCodeAt(i) <= 0x36f) {
				while (i < text.length && text.charCodeAt(i) >= 0x300 && text.charCodeAt(i) <= 0x36f) i++;
				char = text.slice(start, i).normalize("NFC");
			} else {
				const single = text[start]!;
				char = code < 0x300 ? single : single.normalize("NFC");
			}
			const id = font.cmap[char];
			if (id === undefined) throw Error("Unsupported character: "+char);
			const glyph = font.glyphs[id]!;
			clusters.push({ char,id,glyph,start:base+start,end:base+i,advance:glyph.advance,offsetX:0,offsetY:0 });
		}
		return clusters;
	},
};

interface Positioned extends Cluster { x: number; y: number }
interface Line {
	start: number;
	end: number;
	width: number;
	items: Positioned[];
}
export interface TextLayout {
	width: number;
	height: number;
	lineHeight: number;
	lines: Line[];
	items: Positioned[];
}
export interface Caret { offset: number; line: number }

export class TextEngine {
	private readonly hasPairs: boolean;
	private readonly asciiIds: Int32Array;
	private readonly asciiGlyphs: (Glyph | undefined)[];
	private readonly asciiChars: string[];

	constructor(readonly font: FontInfo, readonly shaper: Shaper = latin) {
		this.hasPairs = Object.keys(font.pairs).length > 0;
		this.asciiIds = new Int32Array(128);
		this.asciiGlyphs = new Array<Glyph | undefined>(128);
		this.asciiChars = new Array<string>(128);
		for (let c = 0; c < 128; c++) {
			const ch = String.fromCharCode(c);
			this.asciiChars[c] = ch;
			const id = font.cmap[ch];
			if (id !== undefined) {
				this.asciiIds[c] = id;
				this.asciiGlyphs[c] = font.glyphs[id];
			} else {
				this.asciiIds[c] = -1;
			}
		}
	}

	private shapeLatin(text: string, from: number, to: number): Cluster[] {
		const font = this.font;
		const asciiIds = this.asciiIds;
		const asciiGlyphs = this.asciiGlyphs;
		const asciiChars = this.asciiChars;
		const clusters: Cluster[] = [];
		for (let i = from; i < to;) {
			const start = i++;
			const code = text.charCodeAt(start);
			const hasCombining = i < to && text.charCodeAt(i) >= 0x300 && text.charCodeAt(i) <= 0x36f;
			if (!hasCombining && code < 128) {
				const id = asciiIds[code]!;
				if (id < 0) throw Error("Unsupported character: "+asciiChars[code]!);
				const glyph = asciiGlyphs[code]!;
				clusters.push({
					char: asciiChars[code]!, id, glyph,
					start, end: i, advance: glyph.advance, offsetX: 0, offsetY: 0,
				});
				continue;
			}
			let char: string;
			if (hasCombining) {
				while (i < to && text.charCodeAt(i) >= 0x300 && text.charCodeAt(i) <= 0x36f) i++;
				char = text.slice(start, i).normalize("NFC");
			} else {
				const single = text[start]!;
				char = code < 0x300 ? single : single.normalize("NFC");
			}
			const id = font.cmap[char];
			if (id === undefined) throw Error("Unsupported character: "+char);
			const glyph = font.glyphs[id]!;
			clusters.push({ char, id, glyph, start, end: i, advance: glyph.advance, offsetX: 0, offsetY: 0 });
		}
		return clusters;
	}

	layout(text: string, size: number, maxWidth = Infinity, kern = true): TextLayout {
		if (!(size > 0 && Number.isFinite(size) && maxWidth >= 0)) throw Error("Invalid text dimensions");
		const font = this.font;
		const lineHeight = (font.ascent-font.descent+font.lineGap)*size;
		const ascent = font.ascent*size;
		// A box fitted to this text can lose a few bits while adding and removing
		// padding. That must not push the last glyph onto a new line.
		const edge = maxWidth+size*1e-6;
		const lines: Line[] = [];
		const items: Positioned[] = [];
		const isLatin = this.shaper === latin;
		const useKern = kern && (!isLatin || this.hasPairs);
		let width = 0, base = 0;
		const len = text.length;
		for (;;) {
			const nl = text.indexOf("\n", base);
			const end = nl < 0 ? len : nl;
			const chars = isLatin
				? this.shapeLatin(text, base, end)
				: this.shaper.shape(font, text.slice(base, end), base);
			let first = 0;
			do {
				let pen = 0, lastSpace = first;
				const start = chars[first]?.start ?? base;
				const row: Positioned[] = [];
				const y = lines.length*lineHeight+ascent;
				for (let i = first; i < chars.length; i++) {
					const c = chars[i]!;
					const adjust = useKern && i > first ? this.shaper.pair(font,chars[i-1]!.id,c.id)*size : 0;
					const x = pen + adjust;
					// A separator that would overflow belongs to the previous
					// line. Preserve its source offset without a leading blank.
					const adv = c.advance*size;
					const advance = c.char === " " && x+adv > edge ? 0 : adv;
					if (row.length && x+advance > edge) {
						if (lastSpace > first) row.length = lastSpace-first;
						break;
					}
					row.push({
						char: c.char, id: c.id, glyph: c.glyph, start: c.start, end: c.end,
						x, y, advance, offsetX: c.offsetX*size, offsetY: c.offsetY*size,
					});
					pen = x+advance;
					if (c.char === " ") lastSpace = i+1;
				}
				// Recompute after wrapping so no pair adjustment crosses a line break.
				for (let i=1; i<row.length; i++) row[i-1]!.advance = row[i]!.x-row[i-1]!.x;
				const last = row.length ? row[row.length-1] : undefined;
				first += row.length;
				// Spaces at a soft wrap hang past the line and do not count, as in CSS.
				// At the end of a paragraph they do, so a caret can follow typed spaces.
				let visible = last;
				if (first < chars.length) {
					visible = undefined;
					for (let k = row.length-1; k >= 0; k--) {
						if (row[k]!.char !== " ") { visible = row[k]; break; }
					}
				}
				const span = visible ? visible.x+visible.advance : 0;
				lines.push({ start,end:last?.end ?? start,width:span,items:row });
				for (let k = 0; k < row.length; k++) items.push(row[k]!);
				if (span > width) width = span;
			} while (first < chars.length);
			if (nl < 0) break;
			base = nl + 1;
		}
		return { width, height:lines.length*lineHeight, lineHeight, lines, items };
	}

	measure(text: string, size: number, maxWidth = Infinity, kern = true) {
		if (!(size > 0 && Number.isFinite(size) && maxWidth >= 0)) throw Error("Invalid text dimensions");
		if (maxWidth === Infinity && this.shaper === latin) {
			const font = this.font;
			const lineHeight = (font.ascent-font.descent+font.lineGap)*size;
			const asciiIds = this.asciiIds;
			const asciiGlyphs = this.asciiGlyphs;
			const useKern = kern && this.hasPairs;
			let width = 0, lines = 0, base = 0;
			const len = text.length;
			for (;;) {
				const nl = text.indexOf("\n", base);
				const end = nl < 0 ? len : nl;
				let pen = 0, prevId = -1;
				for (let i = base; i < end;) {
					const start = i++;
					const code = text.charCodeAt(start);
					const hasCombining = i < end && text.charCodeAt(i) >= 0x300 && text.charCodeAt(i) <= 0x36f;
					let id: number;
					let adv: number;
					if (!hasCombining && code < 128) {
						id = asciiIds[code]!;
						if (id < 0) throw Error("Unsupported character: "+this.asciiChars[code]!);
						adv = asciiGlyphs[code]!.advance;
					} else {
						let char: string;
						if (hasCombining) {
							while (i < end && text.charCodeAt(i) >= 0x300 && text.charCodeAt(i) <= 0x36f) i++;
							char = text.slice(start, i).normalize("NFC");
						} else {
							const single = text[start]!;
							char = code < 0x300 ? single : single.normalize("NFC");
						}
						const mapped = font.cmap[char];
						if (mapped === undefined) throw Error("Unsupported character: "+char);
						id = mapped;
						adv = font.glyphs[id]!.advance;
					}
					if (useKern && prevId >= 0) pen += kerning(font, prevId, id)*size;
					pen += adv*size;
					prevId = id;
				}
				lines++;
				if (pen > width) width = pen;
				if (nl < 0) break;
				base = nl + 1;
			}
			return { width, height: lines*lineHeight };
		}
		const {width,height} = this.layout(text,size,maxWidth,kern);
		return {width,height};
	}

	hitTest(run: TextLayout, x: number, y: number): Caret {
		const line = Math.max(0,Math.min(run.lines.length-1,Math.floor(y/run.lineHeight)));
		const row = run.lines[line]!;
		const next = row.items.find(c => x < c.x+c.advance/2);
		return {line,offset:next?.start ?? row.end};
	}

	caretRect(run: TextLayout, caret: Caret) {
		const row = run.lines[caret.line]!;
		const x = row.items.find(c => c.end > caret.offset)?.x ?? row.width;
		return {x,y:caret.line*run.lineHeight,width:1,height:run.lineHeight};
	}
}

export function layout(font: FontInfo, text: string, kern = true) {
	return new TextEngine(font).layout(text,1,Infinity,kern);
}
