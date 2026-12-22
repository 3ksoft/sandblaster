import type { FontInfo } from "./font";
import { TextEngine } from "./text";
import type { Shape } from "./renderer";
import type { SvgInfo } from "./svg";

export const width = 1280, height = 720;
export const batchSize = 10, batches = 6;
export const textCases = [[1000,12],[3000,11],[3000,12],[3000,13],[3000,16],[6000,12]] as const;
export const iconCases = [["Fox",256],["Ikona2",1],["Ikona2",64],["Ikona2",256]] as const;

export function page(font: FontInfo, count: number, size: number) {
	const shapes: Shape[] = [];
	const line = "Zażółć gęślą jaźń. Sandblaster Vector Lab 0123456789. The quick brown fox jumps over the lazy dog. ";
	const content = line.repeat(Math.ceil(count/line.replaceAll(" ","").length));
	const run = new TextEngine(font).layout(content,size,width-32);
	// Keep the benchmark's fixed pitch across faces with different line metrics.
	for (const [index,row] of run.lines.entries()) {
		const baseline = 16+size+index*Math.ceil(size*1.2);
		for (const {glyph,x} of row.items) {
			if (!glyph.bounds.length) continue;
			if (baseline-glyph.bounds[1]!*size > height) throw new Error("Page overflow");
			shapes.push({
				...glyph, x: (16+x-width/2)/size, y: (height/2-baseline)/size, color: 0x1b1a17ff, evenOdd: false,
			});
			if (shapes.length === count) return shapes;
		}
	}
	throw Error("Missing benchmark glyphs");
}

export function grid(info: SvgInfo, name: string, count: number, size: number) {
	const sample = info.samples.find(s => s.name === name);
	if (!sample) throw new Error("Missing sample " + name);
	const cols = Math.ceil(Math.sqrt(count));
	const pitch = size + 8;
	if (cols * pitch > Math.min(width,height)) throw new Error("Grid overflow");
	const shapes: Shape[] = [];
	for (let i = 0; i < count; i++) {
		const x = (i % cols - (cols-1)/2) * pitch/size;
		const y = ((cols-1)/2 - Math.floor(i/cols)) * pitch/size;
		for (const layer of sample.layers) shapes.push({ ...layer, x, y });
	}
	return shapes;
}

export function summarize(ns: number[]) {
	if (!ns.length || ns.some(n => !Number.isFinite(n) || n < 0)) throw new Error("Invalid timings");
	const sorted = [...ns].sort((a,b) => a-b);
	const mid = Math.floor(sorted.length/2);
	return {
		medianUs: (sorted[mid]! + sorted[Math.floor((ns.length-1)/2)]!) / 2000,
		p95Us: sorted[Math.ceil(ns.length*0.95)-1]! / 1000,
		meanUs: ns.reduce((a,b) => a+b,0)/ns.length/1000,
		zeroSamples: ns.filter(n => n === 0).length,
	};
}
