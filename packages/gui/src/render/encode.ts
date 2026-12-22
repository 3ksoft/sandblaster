import type { Clip, DisplayList, DrawImage, DrawShader } from "../schema/index.js";
import type { PackedFonts } from "./fonts.js";
import { glyphWords, rectWords } from "./shaders.generated.js";

export type Draw =
	| { kind: "rect" | "text"; first: number; count: number }
	| { kind: "surface"; command: DrawImage | DrawShader };

// Everything a host needs to draw a frame: instance data for the two pipelines
// and the draws in paint order, six vertices per instance.
export interface EncodedFrame {
	rects: Uint32Array<ArrayBuffer>;
	glyphs: Uint32Array<ArrayBuffer>;
	draws: Draw[];
}

// Adjacent rects share a draw, and so does adjacent text in any font and size.
export function encode(list: DisplayList, slots: PackedFonts["slots"]): EncodedFrame {
	let rectCount = 0, glyphCount = 0;
	for (const c of list) {
		if (c.kind === "rect") rectCount++;
		if (c.kind === "text") glyphCount += c.glyphs.length;
	}
	const rects = new Uint32Array(rectCount*rectWords.stride);
	const glyphs = new Uint32Array(glyphCount*glyphWords.stride);
	const rectFloats = new Float32Array(rects.buffer), glyphFloats = new Float32Array(glyphs.buffer);
	const draws: Draw[] = [];
	rectCount = glyphCount = 0;

	function add(kind: "rect" | "text", first: number, count: number) {
		const last = draws.at(-1);
		if (last?.kind === kind) last.count += count;
		else if (count) draws.push({ kind,first,count });
	}
	function setClip(out: Float32Array, at: number, words: { clipRect: number; clipRadii: number }, clip: Clip) {
		const { x,y,width,height } = clip.rect;
		out.set([x,y,width,height],at+words.clipRect);
		out.set(clip.radii,at+words.clipRadii);
	}

	for (const c of list) {
		if (c.kind === "rect") {
			const at = rectCount*rectWords.stride;
			const { x,y,width,height } = c.rect;
			rectFloats.set([x,y,width,height],at+rectWords.rect);
			rectFloats.set(c.radii,at+rectWords.radii);
			setClip(rectFloats,at,rectWords,c.clip);
			rects[at+rectWords.fill] = c.fill;
			rects[at+rectWords.borderColor] = c.border?.color ?? 0;
			rectFloats[at+rectWords.borderWidth] = c.border?.width ?? 0;
			add("rect",rectCount++,1);
		} else if (c.kind === "text") {
			const map = slots[c.style.font];
			if (!map) throw new RangeError("Font "+c.style.font+" is not loaded");
			const first = glyphCount;
			for (const g of c.glyphs) {
				const slot = map.get(g.glyph);
				if (slot === undefined) continue; // A space has no outline.
				const at = glyphCount++*glyphWords.stride;
				glyphFloats[at+glyphWords.origin] = g.x;
				glyphFloats[at+glyphWords.origin+1] = g.y;
				glyphFloats[at+glyphWords.size] = c.style.size;
				glyphs[at+glyphWords.color] = c.style.color;
				setClip(glyphFloats,at,glyphWords,c.clip);
				glyphs[at+glyphWords.glyph] = slot;
			}
			add("text",first,glyphCount-first);
		} else draws.push({ kind:"surface", command:c });
	}
	return { rects, glyphs:glyphs.subarray(0,glyphCount*glyphWords.stride), draws };
}
