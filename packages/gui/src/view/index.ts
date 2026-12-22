import type { DragPoint, Element } from "../jsx-runtime.js";
import { computeLayout } from "../layout/index.js";
import { contentRect, paint, type LayoutText } from "../paint/index.js";
import type {
	DisplayList, LayoutBox, LayoutOptions, Point, Radii, Rect, Size, StyleSheet, StyleState,
} from "../schema/index.js";
import { resolveStyle } from "../style/resolve.js";
import { createTreeBuilder, type ViewTree } from "./tree.js";

export interface UiOptions {
	/** Returns the elements for the current state of the application. */
	view: () => Element;
	styles: StyleSheet;
	text: LayoutText;
	/** Index of the current theme in the style sheet. */
	theme?: () => number;
}

export type PointerAction = "move" | "down" | "up" | "cancel";

function contains({ x, y, width, height }: Rect, radii: Radii | undefined, point: Point) {
	const dx = point.x - x, dy = point.y - y;
	if (dx < 0 || dy < 0 || dx >= width || dy >= height) return false;
	const right = dx > width / 2, bottom = dy > height / 2;
	const corner = radii?.[right ? (bottom ? 2 : 1) : (bottom ? 3 : 0)] ?? 0;
	const r = Math.min(corner, width / 2, height / 2);
	const cx = r - Math.min(dx, width - dx), cy = r - Math.min(dy, height - dy);
	return cx <= 0 || cy <= 0 || cx * cx + cy * cy <= r * r;
}

// Runs the view after a change and keeps what must outlive it: hover, press and scroll,
// by element ID. All positions are in logical pixels.
export class Ui {
	private build: (view: Element) => ViewTree;
	private tree: ViewTree;
	private options: LayoutOptions = {};
	private size: Size = { width: 0, height: 0 };
	private layoutBoxes: LayoutBox[] = [];
	private stale = true;
	private unpainted = true;

	private pointerAt: Point | null = null;
	// Elements under the pointer and the ones pressed, from the innermost to the root.
	private hovered: number[] = [];
	private active: number[] = [];
	// The element that gets the press and the drag.
	private pressed: number | null = null;
	private scroll = new Map<number, Point>();

	constructor(private config: UiOptions) {
		this.build = createTreeBuilder(config.styles);
		this.tree = { layout: { root: 0, compiled: config.styles.compiled, nodes: [] }, nodes: new Map() };
	}

	/** Whether the last frame is out of date. */
	get dirty() { return this.unpainted; }

	/** Boxes of the last layout in paint order. */
	get boxes(): readonly LayoutBox[] { return this.layoutBoxes; }

	/** The element that a box of the last layout belongs to. */
	element(id: number): Element | undefined { return this.tree.nodes.get(id)?.element; }

	/** Call after changing the application state outside the handlers of the view. */
	update() {
		this.stale = true;
		this.unpainted = true;
	}

	frame({ width, height }: Size): DisplayList {
		if (width !== this.size.width || height !== this.size.height) {
			this.size = { width, height };
			this.stale = true;
		}
		this.refresh();
		this.unpainted = false;
		return paint(this.tree.layout, this.layoutBoxes, this.config.text, this.options);
	}

	/** Send "cancel" when the pointer leaves or the system takes it over. */
	pointer(action: PointerAction, point: Point) {
		this.refresh();
		if (action === "cancel") {
			this.pointerAt = null;
			if (this.pressed !== null) this.release();
			if (this.hover([])) this.update();
			return;
		}
		this.pointerAt = point;
		const path = this.path(point);
		if (action === "down") {
			const target = path.find(id => {
				const { onPress, onDrag } = this.props(id);
				return onPress !== undefined || onDrag !== undefined;
			});
			if (this.pressed !== null) this.release();
			if (target !== undefined && !this.props(target).disabled) {
				this.pressed = target;
				this.active = path;
				this.update();
			}
		}
		if (this.pressed !== null) {
			const id = this.pressed;
			const { onPress, onDrag, disabled } = this.props(id);
			if (action === "up") this.release();
			if (onDrag && !disabled) {
				onDrag(this.dragPoint(id, point));
				this.update();
			}
			if (onPress && !disabled && action === "up" && path.includes(id)) {
				onPress();
				this.update();
			}
		}
		if (this.hover(path)) this.update();
	}

	/** Scrolls the innermost element under the point that can still move in that direction. */
	wheel(point: Point, delta: Point) {
		this.refresh();
		for (const id of this.path(point)) {
			if (this.style(id).overflow !== "scroll") continue;
			const { rect, contentSize, scroll } = this.box(id);
			const x = Math.max(0, Math.min(scroll.x + delta.x, contentSize.width - rect.width));
			const y = Math.max(0, Math.min(scroll.y + delta.y, contentSize.height - rect.height));
			if (x === scroll.x && y === scroll.y) continue;
			this.scroll.set(id, { x, y });
			this.update();
			return;
		}
	}

	// Input must see the boxes of the current state, even between two frames.
	private refresh() {
		if (!this.stale) return;
		this.tree = this.build(this.config.view());
		const { nodes } = this.tree;
		for (const id of Array.from(this.scroll.keys())) if (!nodes.has(id)) this.scroll.delete(id);
		if (this.pressed !== null && !nodes.has(this.pressed)) {
			this.pressed = null;
			this.active = [];
		}
		this.layout();
		// Another element may have moved under a resting pointer. Repeated only once, because
		// a hover style that moves its element away would never settle.
		if (this.pointerAt !== null && this.hover(this.path(this.pointerAt))) this.layout();
		this.stale = false;
	}

	private layout() {
		const states: Record<string, StyleState> = {};
		for (const [id, { element }] of this.tree.nodes) {
			const hover = this.hovered.includes(id), active = this.active.includes(id);
			const disabled = element.props.disabled === true;
			if (hover || active || disabled) states[id] = { hover, active, disabled };
		}
		const scroll: Record<string, Point> = {};
		for (const [id, at] of this.scroll) scroll[id] = at;
		this.options = { theme: this.config.theme?.() ?? 0, states, scroll };
		const measure = (text: string, size: number, maxWidth: number, font: number) => {
			const { width, height } = this.config.text(text, size, maxWidth, font);
			return { width, height };
		};
		this.layoutBoxes = computeLayout(this.tree.layout, this.size, measure, this.options);
	}

	// While something is pressed, no other element reacts to the pointer.
	private hover(path: number[]) {
		const next = this.pressed === null ? path : path.filter(id => this.active.includes(id));
		const same = next.length === this.hovered.length && next.every((id, i) => id === this.hovered[i]);
		this.hovered = next;
		return !same;
	}

	private release() {
		this.pressed = null;
		this.active = [];
		this.update();
	}

	// The topmost element at the point and its ancestors, as painted.
	private path(point: Point): number[] {
		const result: number[] = [];
		for (let i = this.layoutBoxes.length - 1; i >= 0; i--) {
			const { id, rect, clip } = this.layoutBoxes[i]!;
			if (!contains(clip.rect, clip.radii, point) || !contains(rect, this.style(id).radii, point)) continue;
			for (let at: number | null = id; at !== null; at = this.tree.nodes.get(at)!.parent) result.push(at);
			break;
		}
		return result;
	}

	private box(id: number) { return this.layoutBoxes.find(box => box.id === id)!; }
	private props(id: number) { return this.tree.nodes.get(id)!.element.props; }

	private style(id: number) {
		const { compiled } = this.tree.layout;
		return resolveStyle(compiled, this.tree.nodes.get(id)!.node.style, this.options.states?.[id], this.options.theme);
	}

	private dragPoint(id: number, point: Point): DragPoint {
		const { x, y, width, height } = contentRect(this.box(id).rect, this.style(id));
		return { x: point.x - x, y: point.y - y, width, height };
	}
}
