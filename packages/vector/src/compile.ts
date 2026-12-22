import { bakeFont } from "./bakeFont";

async function compile(source: string, license: string, out: string) {
	const bytes = await Bun.file(source).arrayBuffer();
	const { info, paths, compiler } = bakeFont(bytes);
	await Bun.write(out + "font.json", JSON.stringify(info));
	await Bun.write(out + "font.bin", new Blob([
		new Float32Array(compiler.curves), new Uint32Array(compiler.bands),
	]));
	await Bun.write(out + "reference.ttf", bytes);
	await Bun.write(out + "outlines.json", JSON.stringify({ units: info.units, paths }));
	await Bun.write(out + "FONT-LICENSE.txt", Bun.file(license));
	const count = Object.values(info.pairs).reduce((n,row) => n + row.length/2, 0);
	console.log(source, Object.keys(info.glyphs).length, "glyphs,", count, "pairs");
}

const out = "public/generated/";
const dejavu = "node_modules/dejavu-fonts-ttf/";
for (const style of ["Regular","Bold","Italic","BoldItalic"]) {
	const dir = style === "Regular" ? "" : style.toLowerCase()+"/";
	const suffix = style === "Regular" ? "" : "-"+style;
	await compile(dejavu+"ttf/DejaVuSerif"+suffix+".ttf", dejavu+"LICENSE", out+dir);
	await compile("fonts/intel/IntelOneMono-"+style+".ttf","fonts/intel/OFL.txt",out+"intel/"+dir);
}
await Bun.write(out + "SLUG-LICENSE.txt", Bun.file("SLUG-LICENSE.txt"));
