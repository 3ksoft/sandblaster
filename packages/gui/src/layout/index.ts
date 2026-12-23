import type {
	Clip, CompiledLayout, LayoutBox, LayoutNode, LayoutOptions, Placement, Point, Rect, Size,
} from "../schema/index.js";
import { createStyleResolver, type ResolvedStyle, type StyleResolver } from "../style/resolve.js";

export type MeasureText = (text: string, size: number, maxWidth: number, font: number) => Size;

const clamp = (n: number, min: number, max: number) => (n < min ? min : n > max ? max : n);

interface Item {
	node: LayoutNode;
	style: ResolvedStyle;
	basis: number;
	workBasis: number;
	workSize: number;
	weight: number;
	violation: number;
	measuredW: number;
	measuredH: number;
	rect: Rect;
	content: Size;
	children: Item[];
	flow: Item[];
}

const EMPTY_ITEMS: Item[] = [];
const ZERO_RADII: [number, number, number, number] = [0, 0, 0, 0];
const ZERO_POINT: Point = { x: 0, y: 0 };

function withPlace(b: ResolvedStyle, p: Placement): ResolvedStyle {
	return {
		display: b.display,
		direction: b.direction,
		isColumn: b.isColumn,
		align: b.align,
		justify: b.justify,
		grow: p.grow !== undefined ? p.grow : b.grow,
		shrink: b.shrink,
		gap: b.gap,
		width: p.width !== undefined ? p.width : b.width,
		height: p.height !== undefined ? p.height : b.height,
		minWidth: b.minWidth,
		maxWidth: b.maxWidth,
		minHeight: b.minHeight,
		maxHeight: b.maxHeight,
		position: b.position,
		top: p.top !== undefined ? p.top : b.top,
		right: p.right !== undefined ? p.right : b.right,
		bottom: p.bottom !== undefined ? p.bottom : b.bottom,
		left: p.left !== undefined ? p.left : b.left,
		overflow: b.overflow,
		borderWidth: b.borderWidth,
		ringWidth: b.ringWidth,
		radii: b.radii,
		opacity: b.opacity,
		font: b.font,
		fontSize: b.fontSize,
		textAlign: b.textAlign,
		nowrap: b.nowrap,
		padding: b.padding,
		insetT: b.insetT,
		insetR: b.insetR,
		insetB: b.insetB,
		insetL: b.insetL,
		background: b.background,
		borderColor: b.borderColor,
		ringColor: b.ringColor,
		textColor: b.textColor,
	};
}

// Fast node lookup: dense array when IDs are compact, Map fallback for sparse IDs.
export interface NodeLookup {
	get(id: number): LayoutNode | undefined;
}

export function indexNodes(list: readonly LayoutNode[]): NodeLookup {
	let maxId = -1;
	for (let i = 0; i < list.length; i++) {
		const id = list[i]!.id;
		if (id > maxId) maxId = id;
	}
	if (maxId >= 0 && maxId < 65536 && maxId <= list.length * 4) {
		const table = new Array<LayoutNode | undefined>(maxId + 1);
		for (let i = 0; i < list.length; i++) {
			const node = list[i]!;
			table[node.id] = node;
		}
		return { get: (id: number) => table[id] };
	}
	const map = new Map<number, LayoutNode>();
	for (let i = 0; i < list.length; i++) {
		const node = list[i]!;
		map.set(node.id, node);
	}
	return map;
}

// Overflow clips at the inner edge of the border, like CSS.
function clipContent(parent: Clip, box: Rect, border: number, sr: [number, number, number, number] | undefined): Clip {
	const rx = box.x + border, ry = box.y + border;
	const rw = Math.max(0, box.width - 2 * border), rh = Math.max(0, box.height - 2 * border);
	let r0 = 0, r1 = 0, r2 = 0, r3 = 0;
	if (sr) {
		const most = Math.min(box.width, box.height) / 2;
		r0 = Math.max(0, Math.min(sr[0], most) - border);
		r1 = Math.max(0, Math.min(sr[1], most) - border);
		r2 = Math.max(0, Math.min(sr[2], most) - border);
		r3 = Math.max(0, Math.min(sr[3], most) - border);
	}
	const p = parent.rect;
	const x = Math.max(p.x, rx), y = Math.max(p.y, ry);
	const x2 = Math.min(p.x + p.width, rx + rw);
	const y2 = Math.min(p.y + p.height, ry + rh);
	const width = Math.max(0, x2 - x);
	const height = Math.max(0, y2 - y);
	if (x === p.x && y === p.y && width === p.width && height === p.height && !sr) return parent;
	// A single clip cannot represent two intersecting arcs. Keep intact corners.
	// Edges are recomputed from sums, so allow for rounding at fractional positions.
	const pr = parent.radii;
	const px2 = p.x + p.width, py2 = p.y + p.height;
	const rx2 = rx + rw, ry2 = ry + rh;
	const bx2 = x + width, by2 = y + height;
	const pLeft = Math.abs(x - p.x) < 1e-6, pRight = Math.abs(bx2 - px2) < 1e-6;
	const pTop = Math.abs(y - p.y) < 1e-6, pBottom = Math.abs(by2 - py2) < 1e-6;
	const rLeft = Math.abs(x - rx) < 1e-6, rRight = Math.abs(bx2 - rx2) < 1e-6;
	const rTop = Math.abs(y - ry) < 1e-6, rBottom = Math.abs(by2 - ry2) < 1e-6;
	const c0 = Math.max(pLeft && pTop ? pr[0] : 0, rLeft && rTop ? r0 : 0);
	const c1 = Math.max(pRight && pTop ? pr[1] : 0, rRight && rTop ? r1 : 0);
	const c2 = Math.max(pRight && pBottom ? pr[2] : 0, rRight && rBottom ? r2 : 0);
	const c3 = Math.max(pLeft && pBottom ? pr[3] : 0, rLeft && rBottom ? r3 : 0);
	return { rect: { x, y, width, height }, radii: [c0, c1, c2, c3] };
}

// Choose grow/shrink from constrained sizes, but compute shares from the
// original bases. A min and a max can be violated in the same iteration.
function distribute(flow: Item[], totalSizes: number, available: number, horizontal: boolean) {
	const n = flow.length;
	const grow = totalSizes < available;
	let totalWeight = 0;
	for (let i = 0; i < n; i++) {
		const c = flow[i]!;
		const base = c.workBasis;
		const sz = c.workSize;
		let w = 0;
		if (!(grow ? base > sz : base < sz)) {
			const s = c.style;
			w = grow ? s.grow : s.shrink * base;
		}
		c.weight = w;
		totalWeight += w;
	}
	if (totalWeight === 0) return;

	for (let remaining = n; remaining > 0; remaining--) {
		let used = 0;
		for (let i = 0; i < n; i++) {
			const c = flow[i]!;
			used += c.weight !== 0 ? c.workBasis : c.workSize;
		}
		const free = available - used;
		let delta = 0;
		for (let i = 0; i < n; i++) {
			const c = flow[i]!;
			const w = c.weight;
			if (w === 0) continue;
			const target = c.workBasis + free * w / totalWeight;
			const s = c.style;
			const next = horizontal
				? clamp(target, s.minWidth, s.maxWidth)
				: clamp(target, s.minHeight, s.maxHeight);
			c.workSize = next;
			const v = next - target;
			c.violation = v;
			delta += v;
		}
		if (Math.abs(delta) < 1e-8) return;
		const sign = delta > 0 ? 1 : -1;
		totalWeight = 0;
		for (let i = 0; i < n; i++) {
			const c = flow[i]!;
			const w = c.weight;
			if (w !== 0) {
				const v = c.violation;
				if ((v > 0 ? 1 : v < 0 ? -1 : 0) === sign) c.weight = 0;
				else totalWeight += w;
			}
		}
		if (totalWeight === 0) return;
	}
}

export interface LayoutInternal {
	resolve?: StyleResolver;
	nodes?: NodeLookup;
}

// Boxes in paint order. A popup comes after the whole tree that opens it.
export function computeLayout(tree: CompiledLayout, viewport: Size, text: MeasureText,
	options: LayoutOptions = {}, internal?: LayoutInternal): LayoutBox[] {
	const nodes = internal?.nodes ?? indexNodes(tree.nodes);
	const resolve = internal?.resolve ?? createStyleResolver(tree.compiled);
	const result = layoutTree(tree, nodes, resolve, tree.root, null, viewport, text, options);
	for (let i = 0; i < result.length; i++) {
		const { id, rect } = result[i]!;
		const popup = nodes.get(id)!.popup;
		if (popup === undefined) continue;
		const popBoxes = layoutTree(tree, nodes, resolve, popup, rect, viewport, text, options);
		for (let j = 0; j < popBoxes.length; j++) result.push(popBoxes[j]!);
	}
	return result;
}

// Resolve horizontal constraints first so wrapped text contributes its final
// height to every ancestor. All temporary coordinates are parent-local.
// The root fills the viewport, or as a popup stands next to the box that opened it.
function layoutTree(tree: CompiledLayout, nodes: NodeLookup, resolve: StyleResolver, rootId: number,
	opener: Rect | null, viewport: Size, text: MeasureText, options: LayoutOptions): LayoutBox[] {
	const states = options.states;
	const theme = options.theme ?? 0;
	const edit = options.edit;
	const defaultFont = tree.compiled.faces.regular;

	function create(id: number): Item {
		const node = nodes.get(id)!;
		const base = resolve(node.style, states ? states[id] : undefined, theme);
		const style = node.place ? withPlace(base, node.place) : base;
		return {
			node,
			style,
			basis: 0,
			workBasis: 0,
			workSize: 0,
			weight: 0,
			violation: 0,
			measuredW: 0,
			measuredH: 0,
			rect: { x: 0, y: 0, width: 0, height: 0 },
			content: { width: 0, height: 0 },
			children: EMPTY_ITEMS,
			flow: EMPTY_ITEMS,
		};
	}

	const root = create(rootId);
	if (root.style.display === "none") return [];
	// The top of a popup is its distance from the opener. It keeps as much from the window edge.
	const gap = root.style.top ?? 0;
	const above = opener ? opener.y - 2 * gap : 0;
	const below = opener ? viewport.height - opener.y - opener.height - 2 * gap : 0;

	const order: Item[] = [];
	function visit(item: Item) {
		order.push(item);
		if (item.node.kind !== "box") return;
		const ids = item.node.children;
		const count = ids.length;
		if (count === 0) return;
		const list: Item[] = [];
		let hasAbsolute = false;
		for (let i = 0; i < count; i++) {
			const child = create(ids[i]!);
			if (child.style.display === "none") continue;
			if (child.style.position === "absolute") hasAbsolute = true;
			list.push(child);
		}
		if (list.length === 0) return;
		item.children = list;
		if (hasAbsolute) {
			const fl: Item[] = [];
			for (let i = 0; i < list.length; i++) {
				const c = list[i]!;
				if (c.style.position !== "absolute") fl.push(c);
			}
			item.flow = fl;
		} else {
			item.flow = list;
		}
		for (let i = 0; i < list.length; i++) visit(list[i]!);
	}
	visit(root);

	const orderLen = order.length;

	// --- Pass 1: Horizontal (width & x) ---
	for (let i = orderLen - 1; i >= 0; i--) {
		const item = order[i]!;
		const node = item.node;
		const s = item.style;
		let natural = 0;
		if (node.kind === "box") {
			const list = item.flow;
			const len = list.length;
			if (len > 0) {
				if (!s.isColumn) {
					let sum = 0;
					for (let j = 0; j < len; j++) sum += list[j]!.rect.width;
					natural = sum + (len - 1) * s.gap;
				} else {
					for (let j = 0; j < len; j++) {
						const w = list[j]!.rect.width;
						if (w > natural) natural = w;
					}
				}
			}
		} else if (node.kind === "text") {
			const m = text(node.text, s.fontSize, Infinity, s.font ?? defaultFont);
			item.measuredW = m.width;
			item.measuredH = m.height;
			natural = m.width;
		} else if (node.kind === "field") {
			const edited = edit && edit.id === node.id ? edit.text : node.text;
			const m = text(edited, s.fontSize, Infinity, s.font ?? defaultFont);
			item.measuredW = m.width;
			item.measuredH = m.height;
			natural = 0;
		}
		const value = s.width;
		const basis = typeof value === "number" ? value : natural + s.insetL + s.insetR;
		item.basis = basis;
		item.rect.width = clamp(basis, s.minWidth, s.maxWidth);
	}
	{
		const rs = root.style;
		const given = rs.width;
		if (!opener) {
			if (given === undefined || given === "full")
				root.rect.width = clamp(viewport.width, rs.minWidth, rs.maxWidth);
		} else {
			// As wide as the opener, or wider when the content needs it.
			const wide = given === "full" ? opener.width
				: given === undefined ? Math.max(opener.width, root.rect.width) : root.rect.width;
			root.rect.width = Math.min(clamp(wide, rs.minWidth, rs.maxWidth), viewport.width);
		}
	}
	for (let i = 0; i < orderLen; i++) {
		const item = order[i]!;
		const allChildren = item.children;
		const allLen = allChildren.length;
		if (allLen === 0) continue;
		const s = item.style;
		const insetL = s.insetL;
		const available = Math.max(0, item.rect.width - insetL - s.insetR);
		const list = item.flow;
		const flowLen = list.length;
		const itemGap = s.gap;
		const main = !s.isColumn;
		const room = available - (flowLen > 1 ? (flowLen - 1) * itemGap : 0);

		let totalSizes = 0;
		for (let j = 0; j < flowLen; j++) {
			const c = list[j]!;
			const cs = c.style;
			const b = cs.width === "full" ? available : c.basis;
			c.workBasis = b;
			const sz = clamp(b, cs.minWidth, cs.maxWidth);
			c.workSize = sz;
			totalSizes += sz;
		}
		if (main && flowLen > 0) {
			distribute(list, totalSizes, room, true);
			totalSizes = 0;
			for (let j = 0; j < flowLen; j++) totalSizes += list[j]!.workSize;
		}
		const spare = Math.max(0, room - totalSizes);
		const justify = s.justify;
		let cursor = justify === "center" ? spare / 2 : justify === "end" ? spare : 0;
		const step = itemGap + (justify === "between" && flowLen > 1 ? spare / (flowLen - 1) : 0);
		const align = s.align;
		for (let j = 0; j < allLen; j++) {
			const child = allChildren[j]!;
			const cs = child.style;
			const first = cs.left, last = cs.right;
			let pos = 0, size = child.rect.width;
			if (cs.position === "absolute") {
				if (cs.width === "full") size = clamp(available, cs.minWidth, cs.maxWidth);
				else if (cs.width === undefined && first !== undefined && last !== undefined)
					size = clamp(available - first - last, cs.minWidth, cs.maxWidth);
				pos = first ?? (last === undefined ? 0 : available - size - last);
			} else {
				size = child.workSize;
				if (main) {
					pos = cursor;
					cursor += size + step;
				} else {
					if (cs.width === undefined) {
						const target = align === "stretch" ? available : (size < available ? size : available);
						size = clamp(target, cs.minWidth, cs.maxWidth);
					}
					if (align === "center") pos = (available - size) / 2;
					else if (align === "end") pos = available - size;
				}
				if (first !== undefined) pos += first;
				else if (last !== undefined) pos -= last;
			}
			child.rect.width = size;
			child.rect.x = insetL + pos;
		}
	}

	// --- Pass 2: Vertical (height & y) ---
	for (let i = orderLen - 1; i >= 0; i--) {
		const item = order[i]!;
		const node = item.node;
		const s = item.style;
		let natural = 0;
		if (node.kind === "box") {
			const list = item.flow;
			const len = list.length;
			if (len > 0) {
				if (s.isColumn) {
					let sum = 0;
					for (let j = 0; j < len; j++) sum += list[j]!.rect.height;
					natural = sum + (len - 1) * s.gap;
				} else {
					for (let j = 0; j < len; j++) {
						const h = list[j]!.rect.height;
						if (h > natural) natural = h;
					}
				}
			}
		} else if (node.kind === "text") {
			if (!s.nowrap) {
				const maxW = Math.max(0, item.rect.width - s.insetL - s.insetR);
				if (item.measuredW > maxW) {
					const m = text(node.text, s.fontSize, maxW, s.font ?? defaultFont);
					item.measuredW = m.width;
					item.measuredH = m.height;
				}
			}
			natural = item.measuredH;
		} else if (node.kind === "field") {
			natural = item.measuredH;
		}
		const value = s.height;
		const basis = typeof value === "number" ? value : natural + s.insetT + s.insetB;
		item.basis = basis;
		item.rect.height = clamp(basis, s.minHeight, s.maxHeight);
	}
	{
		const rs = root.style;
		const given = rs.height;
		if (!opener) {
			if (given === undefined || given === "full")
				root.rect.height = clamp(viewport.height, rs.minHeight, rs.maxHeight);
		} else {
			root.rect.height = Math.min(root.rect.height, Math.max(0, above, below));
		}
	}
	for (let i = 0; i < orderLen; i++) {
		const item = order[i]!;
		const allChildren = item.children;
		const allLen = allChildren.length;
		if (allLen === 0) continue;
		const s = item.style;
		const insetT = s.insetT;
		const available = Math.max(0, item.rect.height - insetT - s.insetB);
		const list = item.flow;
		const flowLen = list.length;
		const itemGap = s.gap;
		const main = s.isColumn;
		const room = available - (flowLen > 1 ? (flowLen - 1) * itemGap : 0);

		let totalSizes = 0;
		for (let j = 0; j < flowLen; j++) {
			const c = list[j]!;
			const cs = c.style;
			const b = cs.height === "full" ? available : c.basis;
			c.workBasis = b;
			const sz = clamp(b, cs.minHeight, cs.maxHeight);
			c.workSize = sz;
			totalSizes += sz;
		}
		if (main && flowLen > 0) {
			distribute(list, totalSizes, room, false);
			totalSizes = 0;
			for (let j = 0; j < flowLen; j++) totalSizes += list[j]!.workSize;
		}
		const spare = Math.max(0, room - totalSizes);
		const justify = s.justify;
		let cursor = justify === "center" ? spare / 2 : justify === "end" ? spare : 0;
		const step = itemGap + (justify === "between" && flowLen > 1 ? spare / (flowLen - 1) : 0);
		const align = s.align;
		for (let j = 0; j < allLen; j++) {
			const child = allChildren[j]!;
			const cs = child.style;
			const first = cs.top, last = cs.bottom;
			let pos = 0, size = child.rect.height;
			if (cs.position === "absolute") {
				if (cs.height === "full") size = clamp(available, cs.minHeight, cs.maxHeight);
				else if (cs.height === undefined && first !== undefined && last !== undefined)
					size = clamp(available - first - last, cs.minHeight, cs.maxHeight);
				pos = first ?? (last === undefined ? 0 : available - size - last);
			} else {
				size = child.workSize;
				if (main) {
					pos = cursor;
					cursor += size + step;
				} else {
					if (cs.height === undefined) {
						const target = align === "stretch" ? available : (size < available ? size : available);
						size = clamp(target, cs.minHeight, cs.maxHeight);
					}
					if (align === "center") pos = (available - size) / 2;
					else if (align === "end") pos = available - size;
				}
				if (first !== undefined) pos += first;
				else if (last !== undefined) pos -= last;
			}
			child.rect.height = size;
			child.rect.y = insetT + pos;
		}
	}

	// Visible overflow propagates up to the nearest clipping ancestor.
	for (let i = orderLen - 1; i >= 0; i--) {
		const item = order[i]!;
		const s = item.style;
		let extentW = s.insetL + item.measuredW;
		let extentH = s.insetT + item.measuredH;
		const list = item.children;
		for (let j = 0; j < list.length; j++) {
			const c = list[j]!;
			const ov = c.style.overflow;
			const clips = c.node.kind === "field" || ov === "hidden" || ov === "scroll";
			const cw = c.rect.x + (clips ? c.rect.width : c.content.width);
			const ch = c.rect.y + (clips ? c.rect.height : c.content.height);
			if (cw > extentW) extentW = cw;
			if (ch > extentH) extentH = ch;
		}
		const w = extentW + s.insetR;
		const h = extentH + s.insetB;
		item.content.width = w > item.rect.width ? w : item.rect.width;
		item.content.height = h > item.rect.height ? h : item.rect.height;
	}

	const scrollMap = options.scroll;
	const result = new Array<LayoutBox>(orderLen);
	let resultIndex = 0;
	function place(item: Item, x: number, y: number, clip: Clip) {
		const node = item.node;
		const s = item.style;
		const rect = item.rect;
		const content = item.content;
		rect.x += x;
		rect.y += y;
		let sx = 0, sy = 0;
		const isField = node.kind === "field";
		const isScroll = s.overflow === "scroll";
		if (scrollMap && (isField || isScroll)) {
			const requested = scrollMap[node.id];
			if (requested) {
				sx = clamp(requested.x, 0, Math.max(0, content.width - rect.width));
				if (!isField) sy = clamp(requested.y, 0, Math.max(0, content.height - rect.height));
			}
		}
		const scroll = sx === 0 && sy === 0 ? ZERO_POINT : { x: sx, y: sy };
		let contentClip = clip;
		if (isField) {
			// Text scrolled out of a field must not show in its padding.
			const pad = s.padding;
			const left = pad ? pad[3] : 0, right = pad ? pad[1] : 0;
			const inner: Rect = {
				x: rect.x + left, y: rect.y,
				width: Math.max(0, rect.width - left - right), height: rect.height,
			};
			contentClip = clipContent(clip, inner, s.borderWidth, undefined);
		} else if (isScroll || s.overflow === "hidden") {
			contentClip = clipContent(clip, rect, s.borderWidth, s.radii);
		}
		result[resultIndex++] = { id: node.id, rect, clip, contentClip, contentSize: content, scroll };
		const list = item.children;
		const cx = rect.x - sx, cy = rect.y - sy;
		for (let j = 0; j < list.length; j++) place(list[j]!, cx, cy, contentClip);
	}
	const { width, height } = root.rect;
	const up = height > below && above > below;
	const x = opener ? clamp(opener.x, 0, Math.max(0, viewport.width - width)) : 0;
	const y = opener ? (up ? opener.y - gap - height : opener.y + opener.height + gap) : 0;
	place(root, x, y, { rect: { x: 0, y: 0, width: viewport.width, height: viewport.height }, radii: ZERO_RADII });
	return result;
}
