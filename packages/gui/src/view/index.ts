import type { DragPoint, Element } from "../jsx-runtime.js";
import { computeLayout } from "../layout/index.js";
import { contentRect, paint, type LayoutText } from "../paint/index.js";
import type {
	DisplayList, LayoutBox, LayoutOptions, Point, Radii, Rect, Size, StyleSheet, StyleState,
} from "../schema/index.js";
import { resolveStyle } from "../style/resolve.js";
import { nearest } from "./focus.js";
import { hasModifier, navOf, type KeyInput, type Nav } from "./input.js";
import { createTreeBuilder, type ViewTree } from "./tree.js";

/**
 * What the UI takes away from the game under it:
 * - "modal": all input, like a pause menu or an application window;
 * - "overlay": the pointer over what it paints, and the keyboard only while an element with `onKey`
 *   has focus, so a click on a button leaves the keyboard to the game;
 * - "passive": nothing.
 */
export type InputPolicy = "modal" | "overlay" | "passive";

export interface UiOptions {
	/** Returns the elements for the current state of the application. */
	view: () => Element;
	styles: StyleSheet;
	text: LayoutText;
	/** Index of the current theme in the style sheet. */
	theme?: () => number;
	/** "modal" when left out. */
	input?: InputPolicy;
	/** Actions by `KeyInput.code`, for keys without modifiers. They work under every policy. */
	shortcuts?: Record<string, () => void>;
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

// How far to scroll to show a span in a view. A longer span shows its start.
function overshoot(start: number, size: number, viewStart: number, viewSize: number) {
	if (start < viewStart) return start - viewStart;
	return Math.max(0, Math.min(start + size - viewStart - viewSize, start - viewStart));
}

// Runs the view after a change and keeps what must outlive it: hover, press, focus and scroll,
// by element ID. All positions are in logical pixels. The input methods return whether the UI
// took the event. The game must ignore the ones it took.
export class Ui {
	private build: (view: Element) => ViewTree;
	private tree: ViewTree;
	private policy: InputPolicy;
	private options: LayoutOptions = {};
	private size: Size = { width: 0, height: 0 };
	private layoutBoxes: LayoutBox[] = [];
	private stale = true;
	private unpainted = true;

	private pointerAt: Point | null = null;
	// A press that began beside an overlay belongs to the game until release.
	private outside = false;
	// Elements under the pointer and the ones pressed, from the innermost to the root.
	private hovered: number[] = [];
	private active: number[] = [];
	// The element that gets the press and the drag.
	private pressed: number | null = null;
	private focused: number | null = null;
	private scroll = new Map<number, Point>();

	constructor(private config: UiOptions) {
		this.build = createTreeBuilder(config.styles);
		this.tree = { layout: { root: 0, compiled: config.styles.compiled, nodes: [] }, nodes: new Map() };
		this.policy = config.input ?? "modal";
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

	/** Send "cancel" when the pointer leaves or the system takes it over. The game needs it too. */
	pointer(action: PointerAction, point: Point): boolean {
		if (this.policy === "passive") return false;
		this.refresh();
		if (action === "cancel") {
			this.outside = false;
			this.pointerAt = null;
			if (this.pressed !== null) this.release();
			if (this.hover([])) this.update();
			return false;
		}

		const taken = this.pressed !== null || this.covers(point);
		if (action === "down") this.outside = !taken;
		if (this.outside) {
			if (action === "down") this.focus(null);
			if (action === "up") this.outside = false;
			this.pointerAt = null;
			if (this.hover([])) this.update();
			return false;
		}

		this.pointerAt = point;
		const path = this.path(point);
		if (action === "down") {
			if (this.pressed !== null) this.release();
			const target = path.find(id => {
				const { onPress, onDrag } = this.props(id);
				return onPress !== undefined || onDrag !== undefined;
			});
			if (target !== undefined && !this.props(target).disabled) {
				this.pressed = target;
				this.active = path;
				this.update();
			}
			// A press beside the controls ends typing, but a menu keeps its selection.
			const next = path.find(id => this.focusable(id)) ?? null;
			if (next !== null || (this.focused !== null && this.props(this.focused).onKey)) this.focus(next);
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
		return taken;
	}

	/** Scrolls the innermost element under the point that can still move in that direction. */
	wheel(point: Point, delta: Point): boolean {
		if (this.policy === "passive") return false;
		this.refresh();
		if (!this.covers(point)) return false;
		for (const id of this.path(point)) {
			if (this.style(id).overflow !== "scroll") continue;
			const moved = this.scrollBy(id, delta);
			if (moved.x !== 0 || moved.y !== 0) break;
		}
		return true;
	}

	/** Send key presses and repetitions. Releases always belong to the game. */
	key(key: KeyInput): boolean {
		this.refresh();
		if (this.focused !== null) {
			const { onKey } = this.props(this.focused);
			if (onKey) {
				const used = onKey(key);
				this.update();
				if (used) return true;
			}
		}
		const shortcut = hasModifier(key) ? undefined : this.config.shortcuts?.[key.code];
		if (shortcut) {
			if (!key.repeat) {
				shortcut();
				this.update();
			}
			return true;
		}
		const taken = this.policy === "modal" || this.focused !== null;
		const nav = navOf(key);
		if (taken && nav !== null && !(nav === "confirm" && key.repeat)) this.navigate(nav, 0);
		return taken;
	}

	/**
	 * Navigates a modal UI on behalf of a player. Returns whether something reacted, so that the
	 * caller can close the screen on a "back" that nothing used.
	 */
	nav(nav: Nav, player = 0): boolean {
		return this.policy === "modal" && this.navigate(nav, player);
	}

	private navigate(nav: Nav, player: number): boolean {
		this.refresh();
		const { focused } = this;
		for (let id: number | null = focused ?? this.tree.layout.root; id !== null; id = this.parent(id)) {
			const { onNav, onPress } = this.props(id);
			if (onNav) {
				const used = onNav(nav, player);
				this.update();
				if (used) return true;
			}
			if (id === focused && nav === "confirm" && onPress) {
				onPress();
				this.update();
				return true;
			}
		}

		this.refresh();
		const targets = this.layoutBoxes.filter(({ id }) => this.focusable(id));
		if (!targets.length) return false;
		const at = targets.findIndex(({ id }) => id === this.focused);
		let next: number | null = null;
		switch (nav) {
			case "next": next = targets[(at + 1) % targets.length]?.id ?? null; break;
			case "previous": next = targets.at(at < 0 ? -1 : at - 1)?.id ?? null; break;
			case "up": case "down": case "left": case "right":
				next = at < 0 ? targets[0]?.id ?? null : nearest(targets[at]!.rect, targets, nav);
				break;
			case "confirm": case "back":
				// The keyboard goes back to the game.
				if (this.policy !== "overlay") return false;
				this.focus(null);
				return true;
		}
		if (next === null) return false;
		this.focus(next);
		this.reveal(next);
		return true;
	}

	// Input must see the boxes of the current state, even between two frames.
	private refresh() {
		if (!this.stale) return;
		const { nodes: before } = this.tree;
		this.tree = this.build(this.config.view());
		const { nodes } = this.tree;
		for (const id of Array.from(this.scroll.keys())) if (!nodes.has(id)) this.scroll.delete(id);
		this.layout();
		const shown = new Set(this.layoutBoxes.map(box => box.id));

		let changed = false;
		if (this.pressed !== null && !shown.has(this.pressed)) {
			this.release();
			changed = true;
		}
		let focus = this.focused;
		if (focus !== null && (!shown.has(focus) || !this.focusable(focus))) focus = null;
		for (const id of shown)
			if (this.props(id).autofocus && !before.has(id) && this.focusable(id)) focus = id;
		if (focus !== this.focused) {
			this.focused = focus;
			if (focus !== null) this.reveal(focus);
			changed = true;
		}
		// Another element may have moved under a resting pointer.
		if (this.pointerAt !== null && this.hover(this.path(this.pointerAt))) changed = true;
		// Repeated only once, because a hover style that moves its element away would never settle.
		if (changed) this.layout();
		this.stale = false;
	}

	private layout() {
		const states: Record<string, StyleState> = {};
		for (const [id, { element }] of this.tree.nodes) {
			const hover = this.hovered.includes(id), active = this.active.includes(id);
			const focus = id === this.focused, disabled = element.props.disabled === true;
			if (hover || active || focus || disabled) states[id] = { hover, focus, active, disabled };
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

	private focus(id: number | null) {
		if (id === this.focused) return;
		this.focused = id;
		this.update();
	}

	private focusable(id: number) {
		const { onPress, onDrag, onNav, onKey, disabled } = this.props(id);
		if (disabled || this.policy === "passive") return false;
		if (onKey) return true;
		// A drag alone, such as moving a window by its title, cannot be done with keys.
		return this.policy === "modal" && (onPress !== undefined || (onDrag !== undefined && onNav !== undefined));
	}

	// Whether the UI takes the pointer at this point. An overlay lets it through where it paints
	// no background, so its root may span the whole window.
	private covers(point: Point) {
		if (this.policy === "modal") return true;
		return this.layoutBoxes.some(box => {
			if (!this.at(box, point)) return false;
			const { onPress, onDrag } = this.props(box.id);
			const { background = 0, borderWidth = 0 } = this.style(box.id);
			return onPress !== undefined || onDrag !== undefined || (background & 255) > 0 || borderWidth > 0;
		});
	}

	private at({ id, rect, clip }: LayoutBox, point: Point) {
		return contains(clip.rect, clip.radii, point) && contains(rect, this.style(id).radii, point);
	}

	// The topmost element at the point and its ancestors, as painted.
	private path(point: Point): number[] {
		const result: number[] = [];
		const top = this.layoutBoxes.findLast(box => this.at(box, point));
		for (let id = top?.id ?? null; id !== null; id = this.parent(id)) result.push(id);
		return result;
	}

	// Returns how far the content moved.
	private scrollBy(id: number, delta: Point): Point {
		const { rect, contentSize, scroll } = this.box(id);
		const x = Math.max(0, Math.min(scroll.x + delta.x, contentSize.width - rect.width));
		const y = Math.max(0, Math.min(scroll.y + delta.y, contentSize.height - rect.height));
		if (x !== scroll.x || y !== scroll.y) {
			this.scroll.set(id, { x, y });
			this.update();
		}
		return { x: x - scroll.x, y: y - scroll.y };
	}

	// Scrolls every ancestor as far as needed to show the element.
	private reveal(id: number) {
		let { x, y, width, height } = this.box(id).rect;
		for (let at = this.parent(id); at !== null; at = this.parent(at)) {
			const style = this.style(at);
			if (style.overflow !== "scroll") continue;
			const view = contentRect(this.box(at).rect, style);
			const moved = this.scrollBy(at, {
				x: overshoot(x, width, view.x, view.width), y: overshoot(y, height, view.y, view.height),
			});
			x -= moved.x;
			y -= moved.y;
		}
	}

	private box(id: number) { return this.layoutBoxes.find(box => box.id === id)!; }
	private props(id: number) { return this.tree.nodes.get(id)!.element.props; }
	private parent(id: number) { return this.tree.nodes.get(id)!.parent; }

	private style(id: number) {
		const { compiled } = this.tree.layout;
		return resolveStyle(compiled, this.tree.nodes.get(id)!.node.style, this.options.states?.[id], this.options.theme);
	}

	private dragPoint(id: number, point: Point): DragPoint {
		const { x, y, width, height } = contentRect(this.box(id).rect, this.style(id));
		return { x: point.x - x, y: point.y - y, width, height };
	}
}
