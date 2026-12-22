import { expect, test } from "bun:test";
import { Compiler } from "../src/compiler";
import { compileSvg, pathCurves } from "../src/svg";

test("open contours are closed at each move, smooth cubics become quadratics", () => {
	const curves = pathCurves("M0 0h10v10M0 0c0 3 2 4 5 5s0 4 4 4", "", [0,0,10,10]);
	expect(curves[2]![2]).toEqual(curves[0]![0]);
	expect(curves.length).toBeGreaterThan(6);
	expect(curves.at(-1)![2]).toEqual(curves[3]![0]);
});

test("even-odd and inherited color survive a transformed local reference", () => {
	const { layers } = compileSvg(new Compiler(), `<svg viewBox="0 0 10 10">
		<defs><path id="a" d="M0 0h2v2h-2Z"/></defs>
		<g transform="translate(2 1)" fill="#12f" fill-rule="evenodd">
			<use x="3" href="#a" fill-opacity="0.5"/>
		</g>
	</svg>`);
	expect(layers).toHaveLength(1);
	expect(layers[0]!.color).toBe(0x1122ff80);
	expect(layers[0]!.evenOdd).toBe(true);
	expect(layers[0]!.bounds[0]).toBeCloseTo(0);
	expect(layers[0]!.bounds[3]).toBeCloseTo(0.4);
});

test("the metal icon expands strokes and keeps the rod gradient horizontal", async () => {
	const xml = await Bun.file(new URL("../public/samples/ikona2.svg",import.meta.url)).text();
	const { layers } = compileSvg(new Compiler(), xml);
	expect(layers).toHaveLength(102);
	expect(layers.filter(l => l.evenOdd)).toHaveLength(3);
	expect(layers.filter(l => l.gradient && l.gradient.rows[6]! > 0)).toHaveLength(32);
	const rod = layers[4]!;
	const [u,v,offset] = rod.gradient!.rows;
	expect(v).toBeCloseTo(0);
	expect(rod.bounds[0]! * u! + offset!).toBeCloseTo(0);
	expect(rod.bounds[2]! * u! + offset!).toBeCloseTo(1);
});

test("unsupported effects fail during compilation", () => {
	expect(() => compileSvg(new Compiler(), '<svg viewBox="0 0 5 5"><path filter="url(#x)"/></svg>')).toThrow("Unsupported attribute");
});
