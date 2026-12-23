import { indexNodes, type LayoutInternal } from "../layout/index.js";
import type {
	Clip, Color, CompiledLayout, CompiledStyles, DisplayList, LayoutBox, LayoutOptions, Point,
	PositionedGlyph, Rect, Style,
} from "../schema/index.js";
import { createStyleResolver, type ResolvedStyle } from "../style/resolve.js";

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
const ZERO_RADII: [number, number, number, number] = [0, 0, 0, 0];

function fade(color: Color, opacity: number): Color {
	if (opacity === 1) return color;
	return ((color & 0xffffff00) | Math.round((color & 255) * opacity)) >>> 0;
}

function visible(r: Rect, { rect: c }: Clip, margin = 0) {
	return c.width > 0 && c.height > 0 &&
		r.x - margin < c.x + c.width && r.x + r.width + margin > c.x &&
		r.y - margin < c.y + c.height && r.y + r.height + margin > c.y;
}

// Content area inside padding and borders, before scrolling.
export function contentRect(r: Rect, s: Style | ResolvedStyle): Rect {
	const pad = s.padding;
	const top = pad ? pad[0] : 0, right = pad ? pad[1] : 0, bottom = pad ? pad[2] : 0, left = pad ? pad[3] : 0;
	const border = s.borderWidth ?? 0;
	return {
		x: r.x + left + border, y: r.y + top + border,
		width: Math.max(0, r.width - left - right - 2 * border),
		height: Math.max(0, r.height - top - bottom - 2 * border),
	};
}

function shift(mode: string | undefined, free: number) {
	return mode === "center" ? free / 2 : mode === "end" || mode === "right" ? free : 0;
}

function lineCount(source: string): number {
	let count = 1;
	for (let i = source.indexOf("\n"); i >= 0; i = source.indexOf("\n", i + 1)) count++;
	return count;
}

// Text behaves like the anonymous item of a CSS flex container: items-* and
// justify-* place the block of lines, text-* aligns each line within the block.
function placeText(source: string, run: TextRun, area: Rect, s: ResolvedStyle) {
	const across = s.isColumn ? s.align : s.justify;
	const down = s.isColumn ? s.justify : s.align;
	// Without horizontal placement the block fills the area. So does wrapped text.
	const wrapped = run.lines.length > lineCount(source);
	const width = across === undefined || across === "stretch" || wrapped ? area.width : run.width;
	const x = area.x + shift(across, area.width - width);
	const y = area.y + shift(down, area.height - run.height);
	const glyphs: PositionedGlyph[] = [];
	const lines = run.lines;
	const textAlign = s.textAlign;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i]!;
		const start = x + shift(textAlign, Math.max(0, width - line.width));
		const items = line.items;
		for (let j = 0; j < items.length; j++) {
			const g = items[j]!;
			glyphs.push({ glyph: g.id, x: start + g.x + g.offsetX, y: y + g.y + g.offsetY });
		}
	}
	return { glyphs, bounds: { x, y, width: Math.max(width, run.width), height: run.height } };
}

// The text of a field and its top left corner on the screen, for paint and hit testing.
// As in HTML, the line stays in the middle of a taller field.
export function fieldLine(source: string, { rect, scroll }: LayoutBox, s: Style | ResolvedStyle, { faces }: CompiledStyles,
	text: LayoutText): Point & { run: TextRun } {
	const area = contentRect(rect, s);
	const run = text(source, s.fontSize ?? 16, Infinity, s.font ?? faces.regular);
	const x = area.x - scroll.x + shift(s.textAlign, Math.max(0, area.width - run.width));
	return { run, x, y: area.y + (area.height - run.height) / 2 };
}

// Where the caret stands before the character at the offset, from the start of the line.
export function caretX({ lines, width }: TextRun, offset: number): number {
	const items = lines[0]?.items;
	if (!items) return width;
	for (let i = 0; i < items.length; i++) {
		const g = items[i]!;
		if (g.start >= offset) return g.x;
	}
	return width;
}

// Pass the tree and options that produced the boxes. Opacity multiplies down
// the tree into each command, so overlapping translucent elements show through
// one another instead of fading as a group.
export function paint(tree: CompiledLayout, boxes: readonly LayoutBox[], text: LayoutText,
	options: LayoutOptions = {}, internal?: LayoutInternal): DisplayList {
	const nodes = internal?.nodes ?? indexNodes(tree.nodes);
	const resolve = internal?.resolve ?? createStyleResolver(tree.compiled);
	const states = options.states;
	const theme = options.theme ?? 0;
	const editOpt = options.edit;
	const defaultFont = tree.compiled.faces.regular;
	let inherited: Map<number, number> | null = null;
	const list: DisplayList = [];

	for (let b = 0; b < boxes.length; b++) {
		const box = boxes[b]!;
		const node = nodes.get(box.id);
		if (!node) throw new RangeError("Layout box without a tree node");
		const s = resolve(node.style, states ? states[node.id] : undefined, theme);
		const parentOpacity = inherited ? (inherited.get(node.id) ?? 1) : 1;
		const opacity = parentOpacity * s.opacity;
		if (node.kind === "box" && opacity !== 1) {
			if (!inherited) inherited = new Map<number, number>();
			const ch = node.children;
			for (let i = 0; i < ch.length; i++) inherited.set(ch[i]!, opacity);
		}

		const rect = box.rect;
		const clip = box.clip;
		const cr = clip.rect;
		const ring = s.ringWidth;
		if (ring > 0) {
			const ringColor = fade(s.ringColor ?? defaultRing, opacity);
			if ((ringColor & 255) && cr.width > 0 && cr.height > 0 &&
				rect.x - ring < cr.x + cr.width && rect.x + rect.width + ring > cr.x &&
				rect.y - ring < cr.y + cr.height && rect.y + rect.height + ring > cr.y) {
				const sr = s.radii;
				const radii: [number, number, number, number] = sr
					? [sr[0] > 0 ? sr[0] + ring : 0, sr[1] > 0 ? sr[1] + ring : 0,
						sr[2] > 0 ? sr[2] + ring : 0, sr[3] > 0 ? sr[3] + ring : 0]
					: ZERO_RADII;
				list.push({
					kind: "rect", clip, fill: 0, radii,
					rect: { x: rect.x - ring, y: rect.y - ring, width: rect.width + 2 * ring, height: rect.height + 2 * ring },
					border: { width: ring, color: ringColor },
				});
			}
		}
		if (rect.width > 0 && rect.height > 0 && cr.width > 0 && cr.height > 0 &&
			rect.x < cr.x + cr.width && rect.x + rect.width > cr.x &&
			rect.y < cr.y + cr.height && rect.y + rect.height > cr.y) {
			const fill = fade(s.background, opacity);
			const width = s.borderWidth;
			const color = width > 0 ? fade(s.borderColor ?? defaultBorder, opacity) : 0;
			const border = width > 0 && (color & 255) > 0;
			if ((fill & 255) || border) {
				if (width > 0) {
					list.push({ kind: "rect", clip, rect, fill, radii: s.radii ?? ZERO_RADII, border: { width, color } });
				} else {
					list.push({ kind: "rect", clip, rect, fill, radii: s.radii ?? ZERO_RADII });
				}
			}
		}
		if (node.kind === "box") continue;

		const contentClip = box.contentClip;
		const ccr = contentClip.rect;
		if (ccr.width <= 0 || ccr.height <= 0) continue;

		if (node.kind === "text") {
			const textColor = fade(s.textColor ?? defaultText, opacity);
			if (!(textColor & 255)) continue;
			const size = s.fontSize;
			const ax = rect.x + s.insetL, ay = rect.y + s.insetT;
			const aw = Math.max(0, rect.width - s.insetL - s.insetR);
			const ah = Math.max(0, rect.height - s.insetT - s.insetB);
			// Conservative bounds check before shaping text: accounts for scrolling and
			// overflowing text aligned center/end within area.
			const cs = box.contentSize;
			const maxW = cs.width > aw ? cs.width : aw;
			const maxH = cs.height > ah ? cs.height : ah;
			const sx = box.scroll.x, sy = box.scroll.y;
			const margin = size * 0.5;
			if (!(ax - sx - (maxW - aw) - margin < ccr.x + ccr.width &&
				ax - sx + maxW + margin > ccr.x &&
				ay - sy - (maxH - ah) - margin < ccr.y + ccr.height &&
				ay - sy + maxH + margin > ccr.y))
				continue;

			const font = s.font ?? defaultFont;
			const run = text(node.text, size, s.nowrap ? Infinity : aw, font);
			const scrolled: Rect = { x: ax - sx, y: ay - sy, width: aw, height: ah };
			const { glyphs, bounds } = placeText(node.text, run, scrolled, s);
			// Overhangs and stacked accents may leave the line boxes a little.
			if (glyphs.length && visible(bounds, contentClip, margin))
				list.push({ kind: "text", clip: contentClip, style: { font, size, color: textColor }, glyphs });
		} else if (node.kind === "field") {
			const ax = rect.x + s.insetL, ay = rect.y + s.insetT;
			const aw = Math.max(0, rect.width - s.insetL - s.insetR);
			const ah = Math.max(0, rect.height - s.insetT - s.insetB);
			if (!(ax < ccr.x + ccr.width && ax + aw > ccr.x && ay < ccr.y + ccr.height && ay + ah > ccr.y))
				continue;
			const edit = editOpt?.id === node.id ? editOpt : undefined;
			const source = edit?.text ?? node.text;
			const textColor = fade(s.textColor ?? defaultText, opacity);
			const line = fieldLine(source, box, s, tree.compiled, text);
			const from = edit ? line.x + caretX(line.run, Math.min(edit.anchor, edit.caret)) : 0;
			const to = edit ? line.x + caretX(line.run, Math.max(edit.anchor, edit.caret)) : 0;
			if (from < to) {
				list.push({
					kind: "rect", clip: contentClip, fill: fade(selection, opacity), radii: ZERO_RADII,
					rect: { x: from, y: line.y, width: to - from, height: line.run.height },
				});
			}

			const hint = source === "" && node.placeholder !== "";
			const shown = hint ? fieldLine(node.placeholder, box, s, tree.compiled, text) : line;
			const items = shown.run.lines[0]?.items;
			const glyphs: PositionedGlyph[] = [];
			if (items) {
				for (let i = 0; i < items.length; i++) {
					const g = items[i]!;
					glyphs.push({ glyph: g.id, x: shown.x + g.x + g.offsetX, y: shown.y + g.y + g.offsetY });
				}
			}
			const color = hint ? fade(textColor, 0.5) : textColor;
			const style = { font: s.font ?? defaultFont, size: s.fontSize, color };
			if (glyphs.length && (color & 255)) list.push({ kind: "text", clip: contentClip, style, glyphs });
			if (edit?.composed) {
				const start = line.x + caretX(line.run, edit.composed.start);
				list.push({
					kind: "rect", clip: contentClip, fill: textColor, radii: ZERO_RADII,
					rect: { x: start, y: line.y + line.run.height - 1, width: line.x + caretX(line.run, edit.composed.end) - start, height: 1 },
				});
			}
			// The caret after the last character would stand just outside of a full field.
			if (edit && from === to) {
				list.push({
					kind: "rect", clip: contentClip, fill: fade(s.textColor ?? defaultText, opacity), radii: ZERO_RADII,
					rect: { x: Math.max(ax, Math.min(Math.round(from), ax + aw - 1)), y: line.y, width: 1, height: line.run.height },
				});
			}
		} else {
			const ax = rect.x + s.insetL, ay = rect.y + s.insetT;
			const aw = Math.max(0, rect.width - s.insetL - s.insetR);
			const ah = Math.max(0, rect.height - s.insetT - s.insetB);
			if (opacity > 0 && aw > 0 && ah > 0 &&
				ax < ccr.x + ccr.width && ax + aw > ccr.x && ay < ccr.y + ccr.height && ay + ah > ccr.y) {
				const area: Rect = { x: ax, y: ay, width: aw, height: ah };
				list.push(node.kind === "image"
					? { kind: "image", clip: contentClip, rect: area, opacity, image: node.image }
					: { kind: "shader", clip: contentClip, rect: area, opacity, slot: node.slot });
			}
		}
	}
	return list;
}
