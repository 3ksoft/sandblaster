import { DOMParser, type Element } from "@xmldom/xmldom";
import { Path2D, StrokeJoin } from "@napi-rs/canvas";
import svgpath from "svgpath";
import type { Compiler } from "./compiler";
import type { Glyph } from "./font";

type Point = [number, number];
type Curve = [Point, Point, Point];
export interface Layer extends Glyph {
	color: number;
	evenOdd: boolean;
	gradient?: Gradient;
}

interface Gradient {
	rows: number[];
	stops: number[];
}

function mid(a: Point, b: Point): Point {
	return [(a[0]+b[0])/2, (a[1]+b[1])/2];
}

// Match the cubic at t=0, 0.5 and 1. The error is proportional to the
// third difference, which shrinks by a factor of eight per subdivision.
function cubic(out: Curve[], a: Point, b: Point, c: Point, d: Point) {
	const dx = d[0] - a[0] + 3*(b[0]-c[0]);
	const dy = d[1] - a[1] + 3*(b[1]-c[1]);
	const error = Math.hypot(dx,dy);
	if (!Number.isFinite(error)) throw new Error("Non-finite cubic");
	if (error < 0.001) {
		out.push([a, [(3*(b[0]+c[0])-a[0]-d[0])/4, (3*(b[1]+c[1])-a[1]-d[1])/4], d]);
		return;
	}
	const ab = mid(a,b), bc = mid(b,c), cd = mid(c,d);
	const left = mid(ab,bc), right = mid(bc,cd), split = mid(left,right);
	cubic(out, a, ab, left, split);
	cubic(out, split, right, cd, d);
}

export function pathCurves(data: string, transform: string, box: number[]) {
	const path = svgpath(data);
	if (path.err) throw new Error(path.err);
	const [x, y, w, h] = box as [number,number,number,number];
	const scale = 1 / Math.max(w,h);
	path.abs().unshort().unarc().transform(transform)
		.translate(-x-w/2, -y-h/2).scale(scale, -scale);
	const out: Curve[] = [];
	let start: Point = [0,0], pen = start;
	function line(to: Point) {
		if (pen[0] !== to[0] || pen[1] !== to[1]) out.push([pen,to,to]);
		pen = to;
	}
	path.iterate(s => {
		switch (s[0]) {
			case "M": line(start); pen = start = [s[1],s[2]]; break;
			case "L": line([s[1],s[2]]); break;
			case "H": line([s[1],pen[1]]); break;
			case "V": line([pen[0],s[1]]); break;
			case "Q": {
				const to: Point = [s[3],s[4]];
				out.push([pen,[s[1],s[2]],to]);
				pen = to;
				break;
			}
			case "C": {
				const to: Point = [s[5],s[6]];
				cubic(out, pen,[s[1],s[2]],[s[3],s[4]],to);
				pen = to;
				break;
			}
			case "Z": case "z": line(start); break;
			default: throw new Error("Unsupported command " + s[0]);
		}
	});
	line(start);
	return out;
}

function children(node: Element) {
	return Array.from(node.childNodes).filter((child): child is Element => child.nodeType === 1);
}

function rgb(value: string) {
	if (!/^#([a-f0-9]{3}|[a-f0-9]{6})$/i.test(value)) throw new Error("Unsupported color " + value);
	const hex = value.slice(1);
	return parseInt(hex.length === 3 ? [...hex].map(c => c+c).join("") : hex, 16);
}

function gradient(def: Element, bounds: number[], transform: string, box: number[], opacity: number): Gradient {
	// Invert the transformed object bounding box to evaluate the paint in local coordinates.
	const [l,t,r,b] = bounds as [number,number,number,number];
	const triangle = pathCurves(`M${l} ${t}L${r} ${t}L${l} ${b}Z`, transform, box);
	if (triangle.length !== 3) throw new Error("Degenerate gradient bounds");
	const [origin,,right] = triangle[0]!;
	const bottom = triangle[1]![2];
	const ax = right[0]-origin[0], ay = right[1]-origin[1];
	const bx = bottom[0]-origin[0], by = bottom[1]-origin[1];
	const det = ax*by - ay*bx;
	const radial = def.tagName === "radialGradient";
	const num = (key: string, fallback: number) => Number(def.getAttribute(key) ?? fallback);
	const x = radial ? num("cx",0.5) : num("x1",0);
	const y = radial ? num("cy",0.5) : num("y1",0);
	const dx = num("x2",1)-x, dy = num("y2",0)-y;
	const len2 = dx*dx+dy*dy;
	const u = radial ? by/det : (dx*by-dy*ay)/(det*len2);
	const v = radial ? -bx/det : (dy*ax-dx*bx)/(det*len2);
	const shift = radial ? x : (x*dx+y*dy)/len2;
	const rows = [u,v,-u*origin[0]-v*origin[1]-shift,
		-ay/det,ax/det,(ay*origin[0]-ax*origin[1])/det-y, radial ? num("r",0.5) : 0];
	const stops = children(def).flatMap(stop => {
		const color = rgb(stop.getAttribute("stop-color") ?? "#000");
		return [Number(stop.getAttribute("offset")), (color>>16)/255, ((color>>8)&255)/255, (color&255)/255, opacity];
	});
	if (!stops.length || ![...rows,...stops].every(Number.isFinite)) throw new Error("Invalid gradient");
	return { rows, stops };
}

export function compileSvg(compiler: Compiler, xml: string) {
	const document = new DOMParser().parseFromString(xml, "image/svg+xml");
	const root = document.documentElement;
	if (!root || root.tagName !== "svg") throw new Error("Expected svg");
	const box = (root.getAttribute("viewBox") ?? "").trim().split(/[ ,]+/).map(Number);
	if (box.length !== 4 || !box.every(Number.isFinite) || box[2]! <= 0 || box[3]! <= 0)
		throw new Error("Invalid viewBox");
	const layers: Layer[] = [];
	const before = compiler.curves.length;
	function resolve(ref: string) {
		const node = ref.startsWith("#") && document.getElementById(ref.slice(1));
		if (!node) throw new Error("Invalid SVG reference " + ref);
		return node;
	}
	function visit(node: Element, parent: string, inherited: Record<string,string>, depth: number) {
		if (depth > 32) throw new Error("Too many nested SVG references");
		if (node.tagName === "defs") return;
		const style = { ...inherited };
		for (const attr of Array.from(node.attributes)) {
			if (["fill","fill-rule","fill-opacity","stroke","stroke-opacity","stroke-width","stroke-linejoin"].includes(attr.name))
				style[attr.name] = attr.value;
			else if (!["xmlns","viewBox","id","d","transform","cx","cy","r","href","x","y"].includes(attr.name))
				throw new Error("Unsupported attribute " + attr.name);
		}
		const transform = parent + " " + (node.getAttribute("transform") ?? "");
		const num = (name: string) => Number(node.getAttribute(name) ?? 0);
		let data: string;
		switch (node.tagName) {
			case "svg": case "g":
				for (const child of children(node)) visit(child,transform,style,depth+1);
				return;
			case "use":
				visit(resolve(node.getAttribute("href") ?? ""), transform + ` translate(${num("x")} ${num("y")})`,style,depth+1);
				return;
			case "circle": {
				const r = num("r");
				data = `M${num("cx")-r} ${num("cy")}a${r} ${r} 0 1 0 ${2*r} 0a${r} ${r} 0 1 0 ${-2*r} 0Z`;
				break;
			}
			case "path": data = node.getAttribute("d") ?? ""; break;
			default: throw new Error("Unsupported element " + node.tagName);
		}
		for (const kind of ["fill", "stroke"] as const) {
			const paint = style[kind] ?? (kind === "fill" ? "#000" : "none");
			if (paint === "none") continue;
			const opacity = Number(style[kind+"-opacity"] ?? 1);
			if (!(opacity >= 0 && opacity <= 1)) throw new Error("Invalid opacity");
			const ref = /^url\((#[^)]+)\)$/.exec(paint);
			let outline = data;
			if (kind === "stroke") {
				// Expand in local space before applying parent transforms. Scaling up
				// keeps Skia's conic-to-quadratic tolerance small for thin strokes.
				const scaled = svgpath(data).scale(64).toString();
				const stroke = new Path2D(scaled).stroke({
					width: 64 * Number(style["stroke-width"] ?? 1), miterLimit: 4,
					join: style["stroke-linejoin"] === "round" ? StrokeJoin.Round : StrokeJoin.Miter,
				});
				outline = svgpath(stroke.toSVGString()).scale(1/64).toString();
			}
			const curves = pathCurves(outline, transform, box);
			if (!curves.length) continue;
			const layer: Layer = {
				...compiler.append(curves,0),
				color: ref ? 0 : rgb(paint)*256 + Math.round(255*opacity),
				evenOdd: kind === "fill" && style["fill-rule"] === "evenodd",
			};
			if (ref) layer.gradient = gradient(resolve(ref[1]!), new Path2D(data).computeTightBounds(), transform, box, opacity);
			layers.push(layer);
		}
	}
	visit(root, "", {}, 0);
	return { layers, curves: (compiler.curves.length - before)/8 };
}

export interface SvgInfo {
	samples: Array<ReturnType<typeof compileSvg> & { name: string; feature: string; url: string }>;
	curveFloats: number;
	bandCount: number;
}
