import type {
	Clip, CompiledLayout, LayoutBox, LayoutNode, LayoutOptions, Rect, Size, Style,
} from "../schema/index.js";
import { resolveStyle } from "../style/resolve.js";

export type MeasureText = (text: string, size: number, maxWidth: number, font: number) => Size;

const axes = {
	width: { start: "left", end: "right", min: "minWidth", max: "maxWidth", offset: "x", a: 3, b: 1 },
	height: { start: "top", end: "bottom", min: "minHeight", max: "maxHeight", offset: "y", a: 0, b: 2 },
} as const;
type Axis = keyof typeof axes;
const clamp = (n: number, min = 0, max = Infinity) => Math.max(min, Math.min(n, max));

function limit(s: Style, axis: Axis, value: number) {
	const { min, max } = axes[axis];
	return clamp(value, s[min], s[max]);
}

function inset(s: Style, side: number) {
	return (s.padding?.[side] ?? 0) + (s.borderWidth ?? 0);
}

// Overflow clips at the inner edge of the border, like CSS.
function clipContent(parent: Clip, box: Rect, style: Style): Clip {
	const border = style.borderWidth ?? 0;
	const rect = {
		x: box.x+border, y: box.y+border,
		width: Math.max(0,box.width-2*border), height: Math.max(0,box.height-2*border),
	};
	const most = Math.min(box.width,box.height)/2;
	const inner = style.radii?.map(r => Math.max(0,Math.min(r,most)-border)) as Clip["radii"] | undefined;
	const p = parent.rect;
	const x = Math.max(p.x, rect.x), y = Math.max(p.y, rect.y);
	const width = Math.max(0, Math.min(p.x+p.width, rect.x+rect.width)-x);
	const height = Math.max(0, Math.min(p.y+p.height, rect.y+rect.height)-y);
	if (x === p.x && y === p.y && width === p.width && height === p.height && !inner) return parent;
	// A single clip cannot represent two intersecting arcs. Keep intact corners.
	// Edges are recomputed from sums, so allow for rounding at fractional positions.
	const same = (a: number, b: number) => Math.abs(a-b) < 1e-6;
	const corner = (i: number) => {
		let radius = 0;
		for (const source of [parent, { rect, radii: inner }]) {
			const r = source.rect;
			const sameX = i === 1 || i === 2 ? same(x+width,r.x+r.width) : same(x,r.x);
			const sameY = i >= 2 ? same(y+height,r.y+r.height) : same(y,r.y);
			if (sameX && sameY) radius = Math.max(radius, source.radii?.[i] ?? 0);
		}
		return radius;
	};
	return { rect: { x,y,width,height }, radii: [corner(0),corner(1),corner(2),corner(3)] };
}

// Choose grow/shrink from constrained sizes, but compute shares from the
// original bases. A min and a max can be violated in the same iteration.
function distribute(styles: Style[], bases: number[], sizes: number[], available: number, axis: Axis) {
	const grow = sizes.reduce((a,b) => a+b,0) < available;
	const weights = styles.map((s,i) => {
		const base = bases[i]!;
		if (grow ? base > sizes[i]! : base < sizes[i]!) return 0;
		return grow ? s.grow ?? 0 : (s.shrink ?? 1)*base;
	});
	const violations = new Array<number>(sizes.length);
	for (let remaining = weights.length; remaining > 0; remaining--) {
		const total = weights.reduce((a,b) => a+b,0);
		if (!total) return;
		const free = available - sizes.reduce((sum,size,i) => sum+(weights[i] ? bases[i]! : size),0);
		let delta = 0;
		for (const [i,weight] of weights.entries()) {
			if (!weight) continue;
			const target = bases[i]! + free*weight/total;
			const next = limit(styles[i]!,axis,target);
			sizes[i] = next;
			violations[i] = next-target;
			delta += next-target;
		}
		if (Math.abs(delta) < 1e-8) return;
		for (let i=0; i<weights.length; i++) {
			if (weights[i] && Math.sign(violations[i]!) === Math.sign(delta)) weights[i] = 0;
		}
	}
}

// Boxes in paint order. A popup comes after the whole tree that opens it.
export function computeLayout(tree: CompiledLayout, viewport: Size, text: MeasureText,
	options: LayoutOptions = {}): LayoutBox[] {
	const nodes = new Map(tree.nodes.map(node => [node.id,node]));
	const result = layoutTree(tree,nodes,tree.root,null,viewport,text,options);
	for (let i = 0; i < result.length; i++) {
		const { id,rect } = result[i]!;
		const popup = nodes.get(id)!.popup;
		if (popup === undefined) continue;
		for (const box of layoutTree(tree,nodes,popup,rect,viewport,text,options)) result.push(box);
	}
	return result;
}

// Resolve horizontal constraints first so wrapped text contributes its final
// height to every ancestor. All temporary coordinates are parent-local.
// The root fills the viewport, or as a popup stands next to the box that opened it.
function layoutTree(tree: CompiledLayout, nodes: Map<number, LayoutNode>, rootId: number, opener: Rect | null,
	viewport: Size, text: MeasureText, options: LayoutOptions): LayoutBox[] {
	const create = (id: number) => {
		const node = nodes.get(id)!;
		const style = resolveStyle(tree.compiled, node.style, options.states?.[id], options.theme);
		if (node.place) Object.assign(style, node.place);
		return {
			node, style, basis:0, rect: { x:0, y:0, width:0, height:0 },
			content: { width:0, height:0 }, measured: { width:0, height:0 },
			main: style.direction === "column" ? "height" as const : "width" as const,
		};
	};
	type Item = ReturnType<typeof create>;
	const root = create(rootId);
	if (root.style.display === "none") return [];
	// The top of a popup is its distance from the opener. It keeps as much from the window edge.
	const gap = root.style.top ?? 0;
	const above = opener ? opener.y-2*gap : 0;
	const below = opener ? viewport.height-opener.y-opener.height-2*gap : 0;
	const children = new Map<Item, Item[]>();
	const flow = new Map<Item, Item[]>();
	const order: Item[] = [];
	function visit(item: Item) {
		order.push(item);
		const ids = item.node.kind === "box" ? item.node.children : [];
		const list = ids.map(create).filter(c => c.style.display !== "none");
		children.set(item,list);
		flow.set(item,list.filter(c => c.style.position !== "absolute"));
		for (const child of list) visit(child);
	}
	visit(root);

	for (const axis of ["width","height"] as const) {
		const { a,b,start,end,offset } = axes[axis];
		const padding = (s: Style) => inset(s,a)+inset(s,b);
		for (let i = order.length-1; i >= 0; i--) {
			const item = order[i]!;
			const { node,style:s,rect } = item;
			const list = flow.get(item)!;
			let natural = 0;
			if (node.kind === "text") {
				const width = axis === "width" || s.nowrap ? Infinity : Math.max(0,rect.width-paddingWidth(s));
				item.measured = text(node.text,s.fontSize ?? 16,width,s.font ?? tree.compiled.faces.regular);
				natural = item.measured[axis];
			} else if (node.kind === "field") {
				const edited = options.edit?.id === node.id ? options.edit.text : node.text;
				item.measured = text(edited,s.fontSize ?? 16,Infinity,s.font ?? tree.compiled.faces.regular);
				natural = axis === "width" ? 0 : item.measured.height;
			} else if (item.main === axis) {
				natural = list.reduce((sum,c) => sum+c.rect[axis],0) + Math.max(0,list.length-1)*(s.gap ?? 0);
			} else {
				for (const c of list) natural = Math.max(natural,c.rect[axis]);
			}
			const value = s[axis];
			item.basis = typeof value === "number" ? value : natural+padding(s);
			rect[axis] = limit(s,axis,item.basis);
		}
		const given = root.style[axis];
		if (!opener) {
			if (given === undefined || given === "full") root.rect[axis] = limit(root.style,axis,viewport[axis]);
		} else if (axis === "height") {
			root.rect.height = Math.min(root.rect.height,Math.max(0,above,below));
		} else {
			// As wide as the opener, or wider when the content needs it.
			const wide = given === "full" ? opener.width
				: given === undefined ? Math.max(opener.width,root.rect.width) : root.rect.width;
			root.rect.width = Math.min(limit(root.style,axis,wide),viewport.width);
		}

		for (const item of order) {
			const { style:s,rect } = item;
			const available = Math.max(0,rect[axis]-padding(s));
			const list = flow.get(item)!;
			const gap = s.gap ?? 0;
			const main = axis === item.main;
			const bases = list.map(c => c.style[axis] === "full" ? available : c.basis);
			const sizes = list.map((c,i) => limit(c.style,axis,bases[i]!));
			const room = available - Math.max(0,list.length-1)*gap;
			if (main) distribute(list.map(c => c.style),bases,sizes,room,axis);
			const spare = Math.max(0,room-sizes.reduce((a,b) => a+b,0));
			let cursor = s.justify === "center" ? spare/2 : s.justify === "end" ? spare : 0;
			const step = gap + (s.justify === "between" && list.length > 1 ? spare/(list.length-1) : 0);
			let index = 0;
			for (const child of children.get(item)!) {
				const cs = child.style;
				const first = cs[start], last = cs[end];
				let pos = 0, size = child.rect[axis];
				if (cs.position === "absolute") {
					if (cs[axis] === "full") size = limit(cs,axis,available);
					else if (cs[axis] === undefined && first !== undefined && last !== undefined)
						size = limit(cs,axis,available-first-last);
					pos = first ?? (last === undefined ? 0 : available-size-last);
				} else {
					size = sizes[index++]!;
					if (main) {
						pos = cursor;
						cursor += size+step;
					} else {
						if (cs[axis] === undefined) size = limit(cs,axis,
							(s.align ?? "stretch") === "stretch" ? available : Math.min(size,available));
						if (s.align === "center") pos = (available-size)/2;
						if (s.align === "end") pos = available-size;
					}
					pos += first ?? -(last ?? 0);
				}
				child.rect[axis] = size;
				child.rect[offset] = inset(s,a)+pos;
			}
		}
	}

	// Visible overflow propagates up to the nearest clipping ancestor.
	for (let i = order.length-1; i >= 0; i--) {
		const item = order[i]!;
		for (const axis of ["width","height"] as const) {
			const { a,b,offset } = axes[axis];
			let extent = inset(item.style,a)+item.measured[axis];
			for (const c of children.get(item)!) {
				const clips = c.node.kind === "field" || c.style.overflow === "hidden" || c.style.overflow === "scroll";
				extent = Math.max(extent,c.rect[offset]+(clips ? c.rect[axis] : c.content[axis]));
			}
			item.content[axis] = Math.max(item.rect[axis],extent+inset(item.style,b));
		}
	}

	const result: LayoutBox[] = [];
	function place(item: Item, x: number, y: number, clip: Clip) {
		const { node,style:s,rect,content } = item;
		rect.x += x;
		rect.y += y;
		const list = children.get(item)!;
		const requested = options.scroll?.[node.id];
		const scroll = { x:0,y:0 };
		for (const axis of ["width","height"] as const) {
			const { offset } = axes[axis];
			if (node.kind === "field" ? axis === "width" : s.overflow === "scroll")
				scroll[offset] = clamp(requested?.[offset] ?? 0,0,content[axis]-rect[axis]);
		}
		let contentClip = clip;
		if (node.kind === "field") {
			// Text scrolled out of a field must not show in its padding.
			const left = s.padding?.[3] ?? 0, right = s.padding?.[1] ?? 0;
			const inner = { ...rect, x:rect.x+left, width:Math.max(0,rect.width-left-right) };
			contentClip = clipContent(clip,inner,{ borderWidth:s.borderWidth ?? 0 });
		} else if (s.overflow === "scroll" || s.overflow === "hidden") contentClip = clipContent(clip,rect,s);
		result.push({ id:node.id, rect, clip, contentClip, contentSize:content, scroll });
		for (const c of list) place(c,rect.x-scroll.x,rect.y-scroll.y,contentClip);
	}
	const { width,height } = root.rect;
	const up = height > below && above > below;
	const x = opener ? clamp(opener.x,0,viewport.width-width) : 0;
	const y = opener ? (up ? opener.y-gap-height : opener.y+opener.height+gap) : 0;
	place(root,x,y,{ rect:{ x:0,y:0,...viewport }, radii:[0,0,0,0] });
	return result;
}

function paddingWidth(s: Style) {
	return inset(s,1)+inset(s,3);
}
