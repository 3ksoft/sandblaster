import { expect, test } from "bun:test";
import { difference } from "../src/difference";

test("coverage includes matching ink and excludes common transparency", () => {
	const alpha = (...samples: number[]) => new Uint8ClampedArray(samples.flatMap(a => [1,2,3,a]));
	const { stats,pixels } = difference(alpha(0,32,0,255),alpha(0,0,64,255));
	expect(stats).toEqual({active:3,changed:2,above32:1,max:64,mean:32,canvasInk:287,slugInk:319});
	expect(pixels[7]).toBe(32);
	expect(pixels[11]).toBe(64);
	expect(pixels[4]).toBeGreaterThan(pixels[6]!);
	expect(pixels[8]).toBeLessThan(pixels[10]!);
	expect(() => difference(alpha(255),alpha(0))).toThrow("Missing rendered text");
});
