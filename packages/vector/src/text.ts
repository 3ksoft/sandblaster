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
			while (i < text.length && text.charCodeAt(i) >= 0x300 && text.charCodeAt(i) <= 0x36f) i++;
			const char = text.slice(start,i).normalize("NFC");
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
	constructor(readonly font: FontInfo, readonly shaper: Shaper = latin) {}

	layout(text: string, size: number, maxWidth = Infinity, kern = true): TextLayout {
		if (!(size > 0 && Number.isFinite(size) && maxWidth >= 0)) throw Error("Invalid text dimensions");
		const font = this.font;
		const lineHeight = (font.ascent-font.descent+font.lineGap)*size;
		// A box fitted to this text can lose a few bits while adding and removing
		// padding. That must not push the last glyph onto a new line.
		const edge = maxWidth+size*1e-6;
		const lines: Line[] = [];
		const items: Positioned[] = [];
		let width = 0, base = 0;
		for (const paragraph of text.split("\n")) {
			const chars = this.shaper.shape(font,paragraph,base);
			let first = 0;
			do {
				let pen = 0, lastSpace = first;
				const start = chars[first]?.start ?? base;
				const row: Positioned[] = [];
				for (let i = first; i < chars.length; i++) {
					const c = chars[i]!;
					const adjust = kern && i > first ? this.shaper.pair(font,chars[i-1]!.id,c.id)*size : 0;
					const x = pen + adjust;
					// A separator that would overflow belongs to the previous
					// line. Preserve its source offset without a leading blank.
					const advance = c.char === " " && x+c.advance*size > edge ? 0 : c.advance*size;
					if (row.length && x+advance > edge) {
						if (lastSpace > first) row.length = lastSpace-first;
						break;
					}
					row.push({ ...c, x, advance, y:lines.length*lineHeight+font.ascent*size,
						offsetX:c.offsetX*size, offsetY:c.offsetY*size });
					pen = x+advance;
					if (c.char === " ") lastSpace = i+1;
				}
				// Recompute after wrapping so no pair adjustment crosses a line break.
				for (let i=1; i<row.length; i++) row[i-1]!.advance = row[i]!.x-row[i-1]!.x;
				const last = row.at(-1);
				first += row.length;
				// Spaces at a soft wrap hang past the line and do not count, as in CSS.
				// At the end of a paragraph they do, so a caret can follow typed spaces.
				const visible = first < chars.length ? row.findLast(c => c.char !== " ") : last;
				const span = visible ? visible.x+visible.advance : 0;
				lines.push({ start,end:last?.end ?? start,width:span,items:row });
				for (const c of row) items.push(c);
				width = Math.max(width,span);
			} while (first < chars.length);
			base += paragraph.length+1;
		}
		return { width, height:lines.length*lineHeight, lineHeight, lines, items };
	}

	measure(text: string, size: number, maxWidth = Infinity, kern = true) {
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
