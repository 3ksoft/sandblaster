import { Compiler } from "./compiler";
import { compileSvg, type SvgInfo } from "./svg";

const compiler = new Compiler();
const samples: SvgInfo["samples"] = [];
for (const [name, feature] of [
	["Orbit", "Elliptical arcs and rotation"],
	["Fox", "Straight edges and sharp corners"],
	["Tide", "Cubic curves and smooth joins"],
	["Target", "Nested contours with even-odd fill"],
	["Bloom", "Quadratic curves and transforms"],
	["Prism", "Overlapping translucent layers"],
	["Ikona2", "Gradients, strokes and nested reuse"],
] as const) {
	const url = "/samples/" + name.toLowerCase() + ".svg";
	const svg = compileSvg(compiler, await Bun.file("public" + url).text());
	samples.push({ name, feature, url, ...svg });
}
const info: SvgInfo = { samples, curveFloats: compiler.curves.length, bandCount: compiler.bandCount };
await Bun.write("public/generated/svg.json", JSON.stringify(info));
await Bun.write("public/generated/svg.bin", new Blob([
	new Float32Array(compiler.curves), new Uint32Array(compiler.bands),
]));
