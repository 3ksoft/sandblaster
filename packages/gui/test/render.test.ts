import { expect, test } from "bun:test";
import { generate } from "../shaders/link.js";
import { encode } from "../src/render/encode.js";
import { packFonts, type FontSource } from "../src/render/fonts.js";
import { glyphWords, rectWords, tableWords } from "../src/render/shaders.generated.js";
import type { Clip, DisplayList, DrawRect, DrawText } from "../src/schema/index.js";

test("the generated shaders are up to date with the schema and shader sources", async () => {
	const file = Bun.file(new URL("../src/render/shaders.generated.ts",import.meta.url));
	expect(await file.text()).toBe(generate());
});

// Glyph 3 has one curve in one band per axis, glyph 1 is a space.
function font(curve: number): FontSource {
	const data = new ArrayBuffer(8*4+6*4);
	new Float32Array(data,0,8).fill(curve);
	new Uint32Array(data,32).set([4,1,5,1,0,0]);
	return { data, info:{ bandCount:1, curveFloats:8, glyphs:{
		1:{ bounds:[],base:0 }, 3:{ bounds:[0,-0.25,0.5,0.75],base:0 },
	} } };
}

test("packed fonts rebase bands and curves and skip glyphs without outlines", () => {
	const fonts = packFonts([font(1),font(2)]);
	expect([...fonts.curves]).toEqual([...Array(8).fill(1),...Array(8).fill(2)]);
	expect(fonts.slots.map(map => [...map])).toEqual([[[3,0]],[[3,1]]]);
	const words = new Uint32Array(fonts.table), at = tableWords.stride;
	expect([...new Float32Array(fonts.table,at*4,4)]).toEqual([0,-0.25,0.5,0.75]);
	const header = words[at+tableWords.header]!;
	// Follow the same path as the shader: header, list, curve.
	const list = fonts.bands[header]!+words[at+tableWords.bandBase]!;
	const curve = fonts.bands[list]!+words[at+tableWords.curveBase]!;
	expect(fonts.curves[curve*8]).toBe(2);
});

const clip: Clip = { rect:{ x:1,y:2,width:30,height:40 }, radii:[5,6,7,8] };
const rect: DrawRect = {
	kind:"rect", clip, rect:{ x:10,y:20,width:5,height:6 }, fill:0xff0000ff, radii:[1,2,3,4], border:{ width:1.5,color:0x00ff0080 },
};
const text = (face: number, size: number, ...ids: number[]): DrawText => ({
	kind:"text", clip, style:{ font:face,size,color:0xffffffff }, glyphs:ids.map((glyph,i) => ({ glyph,x:i*size,y:9 })),
});

test("adjacent commands share draws across fonts and sizes, but never change paint order", () => {
	const { slots } = packFonts([font(1),font(2)]);
	const image = { kind:"image" as const, clip, rect:rect.rect, opacity:1, image:0 };
	const list: DisplayList = [rect,rect,text(0,12,3,1,3),text(1,20,3),text(0,12,1),rect,image,rect,text(0,12,1)];
	const frame = encode(list,slots);
	expect(frame.draws).toEqual([
		{ kind:"rect",first:0,count:2 }, { kind:"text",first:0,count:3 }, { kind:"rect",first:2,count:1 },
		{ kind:"surface",command:image }, { kind:"rect",first:3,count:1 },
	]);
	expect(frame.glyphs).toHaveLength(3*glyphWords.stride);
	expect(encode([],slots).draws).toEqual([]);
	expect(() => encode([text(2,12,3)],slots)).toThrow("not loaded");
});

test("instances carry geometry, clip and packed colors at the generated offsets", () => {
	const { rects,glyphs } = encode([rect,text(1,20,1,3)],packFonts([font(1),font(2)]).slots);
	const r = new Float32Array(rects.buffer), g = new Float32Array(glyphs.buffer);
	expect([...r.slice(0,16)]).toEqual([10,20,5,6,1,2,3,4,1,2,30,40,5,6,7,8]);
	expect([rects[rectWords.fill],rects[rectWords.borderColor],r[rectWords.borderWidth]]).toEqual([0xff0000ff,0x00ff0080,1.5]);
	expect([...g.slice(0,3)]).toEqual([20,9,20]);
	expect([...g.slice(glyphWords.clipRect,glyphWords.clipRect+8)]).toEqual([1,2,30,40,5,6,7,8]);
	expect([glyphs[glyphWords.color],glyphs[glyphWords.glyph]]).toEqual([0xffffffff,1]);
});
