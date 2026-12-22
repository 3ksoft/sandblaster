import type { PathCommand } from "opentype.js";
import type { Glyph } from "./font";

type Point = [number, number];
type Curve = [Point, Point, Point];

export function contours(commands: PathCommand[], units: number) {
	const curves: Curve[] = [];
	let start: Point = [0, 0], pen = start;
	function add(end: Point, control = end) {
		curves.push([pen, control, end]);
		pen = end;
	}
	for (const cmd of commands) {
		if (cmd.type === "Z") {
			if (pen[0] !== start[0] || pen[1] !== start[1]) add(start);
			continue;
		}
		const end: Point = [cmd.x / units, cmd.y / units];
		switch (cmd.type) {
			case "M": pen = start = end; break;
			case "L": add(end); break;
			case "Q": add(end, [cmd.x1 / units, cmd.y1 / units]); break;
			case "C": throw new Error("Expected quadratic TrueType outlines");
		}
	}
	return curves;
}

export class Compiler {
	readonly curves: number[] = [];
	readonly bands: number[] = [];
	readonly bandCount = 8;

	append(path: Curve[], advance: number): Glyph {
		const base = this.bands.length;
		if (!path.length) return { advance, base, bounds: [] };
		const offset = this.curves.length / 8;
		const boxes = path.map(([a, b, c], index) => {
			this.curves.push(...a, ...b, ...c, 0, 0);
			return {
				id: offset + index,
				low: [Math.min(a[0], b[0], c[0]), Math.min(a[1], b[1], c[1])] as Point,
				high: [Math.max(a[0], b[0], c[0]), Math.max(a[1], b[1], c[1])] as Point,
			};
		});
		const axes = [0, 1] as const;
		const low = axes.map(d => Math.min(...boxes.map(b => b.low[d])));
		const high = axes.map(d => Math.max(...boxes.map(b => b.high[d])));
		// Header pairs (absolute list offset, length), horizontal then vertical.
		const n = this.bandCount;
		this.bands.push(...Array(4 * n).fill(0));
		let header = base;
		for (const axis of [1, 0] as const) {
			const ray = axis === 1 ? 0 : 1;
			boxes.sort((a, b) => b.high[ray] - a.high[ray]);
			const step = (high[axis]! - low[axis]!) / n;
			for (let i = 0; i < n; i++) {
				const edge = low[axis]! + step * i;
				const begin = this.bands.length;
				for (const b of boxes) {
					if (b.low[axis] === b.high[axis]) continue;
					if (b.low[axis] <= edge + step + 1/1024 && b.high[axis] >= edge - 1/1024)
						this.bands.push(b.id);
				}
				this.bands[header++] = begin;
				this.bands[header++] = this.bands.length - begin;
			}
		}
		return { advance, base, bounds: [...low, ...high] };
	}
}
