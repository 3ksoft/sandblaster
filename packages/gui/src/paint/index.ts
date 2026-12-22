import type {
	Clip, Color, CompiledLayout, CompiledStyles, DisplayList, LayoutBox, LayoutOptions, Point,
	PositionedGlyph, Rect, Style,
} from "../schema/index.js";
import { resolveStyle } from "../style/resolve.js";

// The part of a laid out text run that paint and text fields need. x and y are relative to
// the top left corner of the run, y pointing down to the baseline.
export interface TextRun {
	width: number;
	height: number;
	lines: readonly {
		width: number;
		items: readonly {
			id: number; x: number; y: number; offsetX: number; offsetY: number;
			/** Offset of the character in the source, in UTF-16 units. */
			start: number;
			advance: number;
		}[];
	}[];
}
export type LayoutText = (text: string, size: number, maxWidth: number, font: number) => TextRun;

// CSS initial text color and the default border and ring colors of Tailwind
// (gray-200, blue-500 at 50%). Tailwind leaves the selection to the browser.
const defaultText = 0x000000ff;
const defaultBorder = 0xe5e7ebff;
const defaultRing = 0x3b82f680;
const selection = 0x3b82f680;

function fade(color: Color, opacity: number): Color {
	return ((color & 0xffffff00) | Math.round((color & 255) * opacity)) >>> 0;
}

function visible(r: Rect, { rect: c }: Clip, margin = 0) {
	return c.width > 0 && c.height > 0 &&
		r.x-margin < c.x+c.width && r.x+r.width+margin > c.x &&
		r.y-margin < c.y+c.height && r.y+r.height+margin > c.y;
}

// Content area inside padding and borders, before scrolling.
export function contentRect(r: Rect, s: Style): Rect {
	const [top,right,bottom,left] = s.padding ?? [0,0,0,0];
	const border = s.borderWidth ?? 0;
	return {
		x: r.x+left+border, y: r.y+top+border,
		width: Math.max(0,r.width-left-right-2*border),
		height: Math.max(0,r.height-top-bottom-2*border),
	};
}

function shift(mode: string | undefined, free: number) {
	return mode === "center" ? free/2 : mode === "end" || mode === "right" ? free : 0;
}

// Text behaves like the anonymous item of a CSS flex container: items-* and
// justify-* place the block of lines, text-* aligns each line within the block.
function placeText(source: string, run: TextRun, area: Rect, s: Style) {
	const column = s.direction === "column";
	const across = column ? s.align : s.justify;
	const down = column ? s.justify : s.align;
	// Without horizontal placement the block fills the area. So does wrapped text.
	const wrapped = run.lines.length > source.split("\n").length;
	const width = across === undefined || across === "stretch" || wrapped ? area.width : run.width;
	const x = area.x+shift(across,area.width-width);
	const y = area.y+shift(down,area.height-run.height);
	const glyphs = run.lines.flatMap(line => {
		const start = x+shift(s.textAlign,Math.max(0,width-line.width));
		return line.items.map((g): PositionedGlyph =>
			({ glyph:g.id, x:start+g.x+g.offsetX, y:y+g.y+g.offsetY }));
	});
	return { glyphs, bounds:{ x,y,width:Math.max(width,run.width),height:run.height } };
}

// The text of a field and its top left corner on the screen, for paint and hit testing.
// As in HTML, the line stays in the middle of a taller field.
export function fieldLine(source: string, { rect,scroll }: LayoutBox, s: Style, { faces }: CompiledStyles,
	text: LayoutText): Point & { run: TextRun } {
	const area = contentRect(rect,s);
	const run = text(source,s.fontSize ?? 16,Infinity,s.font ?? faces.regular);
	const x = area.x-scroll.x+shift(s.textAlign,Math.max(0,area.width-run.width));
	return { run, x, y:area.y+(area.height-run.height)/2 };
}

// Where the caret stands before the character at the offset, from the start of the line.
export function caretX({ lines,width }: TextRun, offset: number): number {
	return lines[0]?.items.find(g => g.start >= offset)?.x ?? width;
}

// Pass the tree and options that produced the boxes. Opacity multiplies down
// the tree into each command, so overlapping translucent elements show through
// one another instead of fading as a group.
export function paint(tree: CompiledLayout, boxes: readonly LayoutBox[], text: LayoutText,
	options: LayoutOptions = {}): DisplayList {
	const nodes = new Map(tree.nodes.map(node => [node.id,node]));
	const inherited = new Map<number,number>();
	const list: DisplayList = [];
	for (const box of boxes) {
		const node = nodes.get(box.id);
		if (!node) throw new RangeError("Layout box without a tree node");
		const s = resolveStyle(tree.compiled,node.style,options.states?.[node.id],options.theme);
		const opacity = (inherited.get(node.id) ?? 1)*(s.opacity ?? 1);
		if (node.kind === "box") for (const child of node.children) inherited.set(child,opacity);

		const { rect,clip,contentClip } = box;
		const ring = s.ringWidth ?? 0;
		const ringColor = fade(s.ringColor ?? defaultRing,opacity);
		if (ring > 0 && (ringColor & 255) && visible(rect,clip,ring)) {
			const round = (i: number) => {
				const radius = s.radii?.[i] ?? 0;
				return radius > 0 ? radius+ring : 0;
			};
			list.push({
				kind:"rect", clip, fill:0, radii:[round(0),round(1),round(2),round(3)],
				rect:{ x:rect.x-ring, y:rect.y-ring, width:rect.width+2*ring, height:rect.height+2*ring },
				border:{ width:ring,color:ringColor },
			});
		}
		const fill = fade(s.background ?? 0,opacity);
		const width = s.borderWidth ?? 0;
		const color = fade(s.borderColor ?? defaultBorder,opacity);
		const border = width > 0 && (color & 255) > 0;
		if (((fill & 255) || border) && rect.width > 0 && rect.height > 0 && visible(rect,clip)) {
			list.push({
				kind:"rect", clip, rect, fill, radii:s.radii ?? [0,0,0,0],
				// A transparent border still insets the fill.
				...(width > 0 && { border:{ width,color } }),
			});
		}
		if (node.kind === "box") continue;

		const area = contentRect(rect,s);
		if (node.kind === "text") {
			const textColor = fade(s.textColor ?? defaultText,opacity);
			if (!(textColor & 255)) continue;
			const size = s.fontSize ?? 16;
			const font = s.font ?? tree.compiled.faces.regular;
			const run = text(node.text,size,s.nowrap ? Infinity : area.width,font);
			const scrolled = { ...area, x:area.x-box.scroll.x, y:area.y-box.scroll.y };
			const { glyphs,bounds } = placeText(node.text,run,scrolled,s);
			// Overhangs and stacked accents may leave the line boxes a little.
			if (glyphs.length && visible(bounds,contentClip,size/2))
				list.push({ kind:"text", clip:contentClip, style:{ font,size,color:textColor }, glyphs });
		} else if (node.kind === "field") {
			if (!visible(area,contentClip)) continue;
			const edit = options.edit?.id === node.id ? options.edit : undefined;
			const source = edit?.text ?? node.text;
			const textColor = fade(s.textColor ?? defaultText,opacity);
			const line = fieldLine(source,box,s,tree.compiled,text);
			const bar = (x: number, width: number, fill: Color) => list.push({
				kind:"rect", clip:contentClip, fill:fade(fill,opacity), radii:[0,0,0,0],
				rect:{ x,y:line.y,width,height:line.run.height },
			});
			const from = edit ? line.x+caretX(line.run,Math.min(edit.anchor,edit.caret)) : 0;
			const to = edit ? line.x+caretX(line.run,Math.max(edit.anchor,edit.caret)) : 0;
			if (from < to) bar(from,to-from,selection);

			const hint = source === "" && node.placeholder !== "";
			const shown = hint ? fieldLine(node.placeholder,box,s,tree.compiled,text) : line;
			const glyphs = (shown.run.lines[0]?.items ?? []).map((g): PositionedGlyph =>
				({ glyph:g.id, x:shown.x+g.x+g.offsetX, y:shown.y+g.y+g.offsetY }));
			const color = hint ? fade(textColor,0.5) : textColor;
			const style = { font:s.font ?? tree.compiled.faces.regular, size:s.fontSize ?? 16, color };
			if (glyphs.length && (color & 255)) list.push({ kind:"text", clip:contentClip, style, glyphs });
			if (edit?.composed) {
				const start = line.x+caretX(line.run,edit.composed.start);
				list.push({
					kind:"rect", clip:contentClip, fill:textColor, radii:[0,0,0,0],
					rect:{ x:start, y:line.y+line.run.height-1, width:line.x+caretX(line.run,edit.composed.end)-start, height:1 },
				});
			}
			// The caret after the last character would stand just outside of a full field.
			if (edit && from === to)
				bar(Math.max(area.x,Math.min(Math.round(from),area.x+area.width-1)),1,s.textColor ?? defaultText);
		} else if (opacity > 0 && area.width > 0 && area.height > 0 && visible(area,contentClip)) {
			const base = { clip:contentClip, rect:area, opacity };
			list.push(node.kind === "image"
				? { kind:"image", ...base, image:node.image }
				: { kind:"shader", ...base, slot:node.slot });
		}
	}
	return list;
}
