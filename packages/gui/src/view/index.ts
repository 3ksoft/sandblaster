import type { DragPoint, Element } from "../jsx-runtime.js";
import { computeLayout } from "../layout/index.js";
import { caretX, contentRect, fieldLine, paint, type LayoutText } from "../paint/index.js";
import type {
	DisplayList, LayoutBox, LayoutOptions, Point, Radii, Rect, Size, StyleSheet, StyleState,
} from "../schema/index.js";
import { resolveStyle } from "../style/resolve.js";
import { editKey, replaceSelection, startEdit, type Edit } from "./field.js";
import { nearest } from "./focus.js";
import { hasModifier, navOf, textOf, type KeyInput, type Nav } from "./input.js";
import { createTreeBuilder, type ViewTree } from "./tree.js";

/**
 * What the UI takes away from the game under it:
 * - "modal": all input, like a pause menu or an application window;
 * - "overlay": the pointer over what it paints, and the keyboard only while a text field or another
 *   element with `onKey` has focus, so a click on a button leaves the keyboard to the game;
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

const tooltipDelay = 500;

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

// Runs the view after a change and keeps what must outlive it: hover, press, focus, scroll and
// the text being edited, by element ID. All positions are in logical pixels. The input methods
// return whether the UI took the event. The game must ignore the ones it took.
export class Ui {
	private build: (view: Element, opened: number | null, hinted: number | null) => ViewTree;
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
	// Present while a field has focus. Setting it to null starts over from the value in the view.
	private edit: Edit | null = null;
	// Where the pointer began to select, and whether the click that gave focus still selects all.
	private selecting: { from: number; all: boolean } | null = null;
	// The element whose popup is open.
	private opened: number | null = null;
	// A press that closes a popup does nothing else, and the game does not see its release.
	private dismissing = false;
	// The element with the tooltip to show and since when the pointer or focus has been on it:
	// null before the first tick, Infinity after a press or a key has hidden the tooltip.
	private hint: { id: number; since: number | null; shown: boolean } | null = null;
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

	/**
	 * Shows tooltips. Call it with the time in milliseconds, on each frame or after input. When
	 * nothing else would, call it again after the returned number of milliseconds.
	 */
	tick(now: number): number | null {
		this.refresh();
		const { hint } = this;
		if (!hint || hint.shown || hint.since === Infinity) return null;
		hint.since ??= now;
		const left = hint.since + tooltipDelay - now;
		if (left > 0) return left;
		hint.shown = true;
		this.update();
		return null;
	}

	/** Send "cancel" when the pointer leaves or the system takes it over. The game needs it too. */
	pointer(action: PointerAction, point: Point): boolean {
		if (this.policy === "passive") return false;
		this.refresh();
		if (action === "cancel") {
			this.outside = false;
			this.dismissing = false;
			this.pointerAt = null;
			this.aim([]);
			if (this.pressed !== null) this.release();
			if (this.hover([])) this.update();
			return false;
		}

		const taken = this.pressed !== null || this.dismissing || this.covers(point);
		if (action === "up") this.dismissing = false;
		if (action === "down") this.outside = !taken;
		if (this.outside) {
			if (action === "down") this.focus(null);
			if (action === "up") this.outside = false;
			this.pointerAt = null;
			this.aim([]);
			if (this.hover([])) this.update();
			return false;
		}

		this.pointerAt = point;
		const path = this.path(point);
		if (action === "down") this.silence();
		if (action === "move" && this.pressed === null) this.aim(path);
		if (action === "down" && this.opened !== null && !path.length) {
			this.dismissing = true;
			this.close();
			return true;
		}
		// In a popup focus follows the pointer, as in a menu, but does not leave a text field.
		if (action === "move" && this.opened !== null && this.pressed === null) {
			const target = path.find(id => this.focusable(id));
			if (target !== undefined && !(this.focused !== null && this.typing(this.focused))) this.focus(target);
		}
		if (action === "down") {
			if (this.pressed !== null) this.release();
			const target = path.find(id => this.pressable(id));
			if (target !== undefined && !this.props(target).disabled) {
				this.pressed = target;
				this.active = path;
				this.update();
			}
			// A press beside the controls ends typing, but a menu keeps its selection.
			const next = path.find(id => this.focusable(id)) ?? null;
			const all = next !== this.focused;
			if (next !== null || (this.focused !== null && this.typing(this.focused))) this.focus(next);
			// The handlers below must know the text that a field has just committed.
			this.refresh();
			if (this.edit && this.pressed !== null && this.pressed === this.focused)
				this.selecting = { from: this.offsetAt(point), all };
		}
		if (this.pressed !== null) {
			const id = this.pressed;
			const { onPress, onDrag, popup, disabled } = this.props(id);
			this.select(point);
			if (action === "up") this.release();
			if (onDrag && !disabled) {
				onDrag(this.dragPoint(id, point));
				this.update();
			}
			if ((onPress || popup) && !disabled && action === "up" && path.includes(id)) this.press(id);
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
		this.silence();
		this.refresh();
		if (this.focused !== null) {
			const { onKey } = this.props(this.focused);
			if (onKey) {
				const used = onKey(key);
				this.update();
				if (used) return true;
				this.refresh();
			}
			if (this.edit && this.type(key, this.edit)) return true;
		}
		const nav = navOf(key);
		// An open popup navigates first: Escape closes it even when it is also a shortcut.
		const plain = !hasModifier(key) && (this.opened === null || nav === null);
		const shortcut = plain ? this.config.shortcuts?.[key.code] : undefined;
		if (shortcut) {
			if (!key.repeat) {
				shortcut();
				this.update();
			}
			return true;
		}
		const taken = this.modal || this.focused !== null;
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

	// Returns whether the edited field used the key. Navigation follows the others, so Enter first
	// commits and then can act on the screen around the field.
	private type(key: KeyInput, edit: Edit): boolean {
		const nav = navOf(key);
		if (nav === "back") {
			const changed = edit.text !== edit.base;
			if (changed) this.props(this.focused!).onChange?.(edit.base);
			this.edit = null;
			this.update();
			if (this.modal) return changed;
			this.focus(null);
			return true;
		}
		if (nav === "confirm" && key.code !== "Space") {
			this.commit();
			return false;
		}

		const typed = textOf(key);
		const next = typed === null ? editKey(edit, key) : replaceSelection(edit, typed);
		if (next === null) return false;
		if (next.text !== edit.text && !this.paintable(next.text)) return true;
		this.edit = next;
		this.update();
		if (next.text !== edit.text) this.props(this.focused!).onChange?.(next.text);
		return true;
	}

	// Gives an edited text to the application. The field then shows what became of it.
	private commit() {
		const { edit, focused } = this;
		if (!edit || focused === null) return;
		this.edit = null;
		this.update();
		if (edit.text !== edit.base) this.props(focused).onCommit?.(edit.text);
	}

	// The shaper throws for a character that the font does not have.
	private paintable(text: string) {
		const { fontSize = 16, font = this.tree.layout.compiled.faces.regular } = this.style(this.focused!);
		try {
			this.config.text(text, fontSize, Infinity, font);
			return true;
		} catch {
			return false;
		}
	}

	private line(edit: Edit) {
		const id = this.focused!;
		return fieldLine(edit.text, this.box(id), this.style(id), this.tree.layout.compiled, this.config.text);
	}

	private offsetAt(point: Point) {
		const { run, x } = this.line(this.edit!);
		const next = run.lines[0]?.items.find(g => point.x - x < g.x + g.advance / 2);
		return next?.start ?? this.edit!.text.length;
	}

	// Moves the caret with the pointer pressed on a field.
	private select(point: Point) {
		const { edit, selecting } = this;
		if (!edit || !selecting) return;
		const caret = this.offsetAt(point);
		if (caret !== selecting.from) selecting.all = false;
		if (selecting.all || (edit.anchor === selecting.from && edit.caret === caret)) return;
		this.edit = { ...edit, anchor: selecting.from, caret };
		this.update();
	}

	// What a click and "confirm" do. A press inside a popup has chosen something, so it closes.
	private press(id: number) {
		const { onPress, popup } = this.props(id);
		const inside = this.opened !== null;
		onPress?.();
		if (inside) this.close();
		else if (popup) this.opened = id;
		this.update();
	}

	private close() {
		const opener = this.opened;
		this.opened = null;
		this.focus(opener !== null && this.focusable(opener) ? opener : null);
		this.update();
	}

	// An open popup takes all input under every policy.
	private get modal() { return this.policy === "modal" || this.opened !== null; }

	// The root of what reacts to input: the open popup or the whole tree.
	private get top(): number {
		const { layout, nodes } = this.tree;
		return (this.opened === null ? undefined : nodes.get(this.opened)?.node.popup) ?? layout.root;
	}

	private reachable(id: number) { return this.lineage(id).at(-1) === this.top; }

	// Waits to show the tooltip of the innermost element that has one.
	private aim(path: number[]) {
		const id = path.find(id => this.props(id).tooltip !== undefined);
		if (id === this.hint?.id) return;
		if (this.hint?.shown) this.update();
		this.hint = id === undefined ? null : { id, since: null, shown: false };
	}

	// Hides the tooltip until the pointer or focus moves to another one.
	private silence() {
		if (!this.hint) return;
		if (this.hint.shown) this.update();
		this.hint = { id: this.hint.id, since: Infinity, shown: false };
	}

	private navigate(nav: Nav, player: number): boolean {
		this.silence();
		this.refresh();
		const { focused } = this;
		for (const id of this.lineage(focused ?? this.top)) {
			const { onNav, onPress, popup } = this.props(id);
			if (onNav) {
				const used = onNav(nav, player);
				this.update();
				if (used) return true;
			}
			if (id === focused && nav === "confirm" && (onPress || popup)) {
				this.press(id);
				return true;
			}
		}
		if (nav === "back" && this.opened !== null) {
			this.close();
			return true;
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
				if (this.modal) return false;
				this.focus(null);
				return true;
		}
		if (next === null) return false;
		this.focus(next);
		this.reveal(next);
		this.hint = null;
		this.aim(this.lineage(next));
		return true;
	}

	// Input must see the boxes of the current state, even between two frames.
	private refresh() {
		if (!this.stale) return;
		const { nodes: before } = this.tree;
		const hinted = this.hint?.shown ? this.hint.id : null;
		this.tree = this.build(this.config.view(), this.opened, hinted);
		const { nodes } = this.tree;
		// Only an edited field stays scrolled.
		for (const id of Array.from(this.scroll.keys())) {
			const node = nodes.get(id)?.node;
			if (!node || (node.kind === "field" && id !== this.focused)) this.scroll.delete(id);
		}
		this.syncEdit();
		this.layout();
		const shown = new Set(this.layoutBoxes.map(box => box.id));
		// The opener may be gone, disabled or hidden, and its popup with it.
		const popup = this.opened === null ? undefined : nodes.get(this.opened)?.node.popup;
		if (popup === undefined || !shown.has(popup)) this.opened = null;

		let changed = false;
		if (this.pressed !== null && !shown.has(this.pressed)) {
			this.release();
			changed = true;
		}
		let focus = this.focused;
		if (focus !== null && (!shown.has(focus) || !this.focusable(focus))) focus = null;
		for (const id of shown)
			if (this.props(id).autofocus && !before.has(id) && this.focusable(id)) focus = id;
		if (focus === null && popup !== undefined && !before.has(popup))
			focus = this.layoutBoxes.find(({ id }) => this.focusable(id))?.id ?? null;
		let committed = false;
		if (focus !== this.focused) {
			if (focus !== null && this.edit) {
				committed = this.edit.text !== this.edit.base;
				this.commit();
			}
			this.focused = focus;
			this.edit = null;
			this.syncEdit();
			if (focus !== null) this.reveal(focus);
			changed = true;
		}
		if (this.edit && this.followCaret(this.edit)) changed = true;
		// Another element may have moved under a resting pointer.
		if (this.pointerAt !== null && this.hover(this.path(this.pointerAt))) changed = true;
		// Repeated only once, because a hover style that moves its element away would never settle.
		if (changed) this.layout();
		if (this.hint && !this.hovered.includes(this.hint.id) && !this.lineage(this.focused).includes(this.hint.id))
			this.hint = null;
		this.stale = committed || (hinted !== null && this.hint === null);
		// The view must know the committed text, also where the new edit begins.
		if (committed) this.edit = null;
		this.refresh();
	}

	// Begins editing in a field that has just got focus and ends it elsewhere.
	private syncEdit() {
		const id = this.focused;
		const node = id === null ? undefined : this.tree.nodes.get(id)?.node;
		if (id === null || node?.kind !== "field" || !this.focusable(id)) {
			this.edit = null;
			return;
		}
		const edit = this.edit ?? startEdit(node.text);
		// The application may store something else than it got in onChange.
		const kept = !this.props(id).onChange || node.text === edit.text;
		this.edit = kept ? edit : {
			text: node.text, base: edit.base,
			anchor: Math.min(edit.anchor, node.text.length), caret: Math.min(edit.caret, node.text.length),
		};
	}

	// Returns whether the field had to scroll.
	private followCaret(edit: Edit): boolean {
		const id = this.focused!, box = this.box(id);
		const { width } = contentRect(box.rect, this.style(id));
		const x = overshoot(caretX(this.line(edit).run, edit.caret), 0, box.scroll.x, width);
		return this.scrollBy(id, { x, y: 0 }).x !== 0;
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
		if (this.edit && this.focused !== null) {
			const { text, anchor, caret } = this.edit;
			this.options.edit = { id: this.focused, text, anchor, caret };
		}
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
		this.selecting = null;
		this.active = [];
		this.update();
	}

	private focus(id: number | null) {
		if (id === this.focused) return;
		this.commit();
		this.focused = id;
		this.update();
	}

	private pressable(id: number) {
		const { onPress, onDrag, value, popup } = this.props(id);
		return onPress !== undefined || onDrag !== undefined || value !== undefined || popup !== undefined;
	}

	// Whether the element holds the keyboard while it has focus.
	private typing(id: number) {
		const { onKey, value } = this.props(id);
		return onKey !== undefined || value !== undefined;
	}

	private focusable(id: number) {
		const { onPress, onDrag, onNav, popup, disabled } = this.props(id);
		if (disabled || this.policy === "passive" || !this.reachable(id)) return false;
		if (this.typing(id)) return true;
		// A drag alone, such as moving a window by its title, cannot be done with keys.
		const pressed = onPress !== undefined || popup !== undefined;
		return this.modal && (pressed || (onDrag !== undefined && onNav !== undefined));
	}

	// Whether the UI takes the pointer at this point. An overlay lets it through where it paints
	// no background, so its root may span the whole window.
	private covers(point: Point) {
		if (this.modal) return true;
		return this.layoutBoxes.some(box => {
			if (!this.at(box, point) || !this.reachable(box.id)) return false;
			const { background = 0, borderWidth = 0 } = this.style(box.id);
			return this.pressable(box.id) || (background & 255) > 0 || borderWidth > 0;
		});
	}

	private at({ id, rect, clip }: LayoutBox, point: Point) {
		return contains(clip.rect, clip.radii, point) && contains(rect, this.style(id).radii, point);
	}

	// The topmost element at the point and its ancestors, as painted. Tooltips do not count, and
	// next to an open popup there is nothing.
	private path(point: Point): number[] {
		return this.lineage(this.layoutBoxes.findLast(box => this.at(box, point) && this.reachable(box.id))?.id ?? null);
	}

	// An element and its ancestors.
	private lineage(id: number | null): number[] {
		const result: number[] = [];
		for (let at = id; at !== null; at = this.parent(at)) result.push(at);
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
