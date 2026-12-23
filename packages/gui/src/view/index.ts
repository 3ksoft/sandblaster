import type { DragPoint, Element } from "../jsx-runtime.js";
import { computeLayout, type LayoutInternal } from "../layout/index.js";
import { caretX, contentRect, fieldLine, paint, type LayoutText, type TextRun } from "../paint/index.js";
import type {
	DisplayList, LayoutBox, LayoutOptions, Point, Radii, Rect, Size, StyleSheet, StyleState,
} from "../schema/index.js";
import { createStyleResolver, type StyleResolver } from "../style/resolve.js";
import { editKey, replaceSelection, selectionOf, startEdit, type Edit } from "./field.js";
import { nearest } from "./focus.js";
import { hasModifier, navOf, typesText, type KeyInput, type Nav } from "./input.js";
import { createUiTreeBuilder, type UiTree } from "./tree.js";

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
	/** Must always give the same for the same text, because the results are kept. Load the fonts first. */
	text: LayoutText;
	/** Index of the current theme in the style sheet. */
	theme?: () => number;
	/** "modal" when left out. */
	input?: InputPolicy;
	/** Actions by `KeyInput.code`, for keys without modifiers. They work under every policy. */
	shortcuts?: Record<string, () => void>;
}

export type PointerAction = "move" | "down" | "up" | "cancel";

/** The pointer shape. The host has a similar one on each platform. */
export type Cursor = "default" | "text";

/** What the host needs to know while a field has focus. */
export interface Editing {
	/** Where input methods should open their window. */
	caret: Rect;
	/** The selected text, or "". */
	selected: string;
}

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
// return whether the UI took the event. The game must ignore the ones it took. The engine calls
// nothing outside: the host reads `dirty`, `editing` and `cursor` after each event.
export class Ui {
	private build: (view: Element, opened: number | null, hinted: number | null) => UiTree;
	private resolve: StyleResolver;
	private tree: UiTree;
	private policy: InputPolicy;
	private options: LayoutOptions = {};
	private size: Size = { width: 0, height: 0 };
	private layoutBoxes: LayoutBox[] = [];
	private boxTable: (LayoutBox | undefined)[] | null = null;
	private boxMap: Map<number, LayoutBox> | null = null;
	private infText: (Map<number, Map<string, TextRun>> | undefined)[] = [];
	private wrapText = new Map<string, TextRun>();
	private lastTextFont = -1;
	private lastTextSize = -1;
	private lastTextMap: Map<string, TextRun> | null = null;
	private cachedTextCount = 0;
	private stale = true;
	private unpainted = true;
	private painted: DisplayList = [];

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
	// Unfinished text of an input method. It shows in the place of the selection.
	private composing: { text: string; caret: number } | null = null;
	// The last key that would type a character but did something else, and whether its text is
	// still to come. That text, and the one of its repetitions, must be dropped.
	private spent: { code: string; pending: boolean } | null = null;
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
		this.build = createUiTreeBuilder(config.styles);
		this.resolve = createStyleResolver(config.styles.compiled);
		this.tree = {
			layout: { root: 0, compiled: config.styles.compiled, nodes: [] },
			byId: { get: () => undefined },
			disabled: [],
			autofocus: [],
			has: () => false,
			node: () => undefined,
			element: () => undefined,
			parent: () => null,
		};
		this.policy = config.input ?? "modal";
	}

	/** Whether the last frame is out of date. */
	get dirty() { return this.unpainted; }

	/** Boxes of the last layout in paint order. */
	get boxes(): readonly LayoutBox[] { return this.layoutBoxes; }

	/** The element that a box of the last layout belongs to. */
	element(id: number): Element | undefined { return this.tree.element(id); }

	/** Present while a field has focus. The host then collects text for it. */
	get editing(): Editing | null {
		this.refresh();
		if (!this.edit) return null;
		const edit = this.composed(this.edit);
		const { run, x, y } = this.line(edit);
		return {
			caret: { x: x + caretX(run, edit.caret), y, width: 1, height: run.height },
			selected: selectionOf(this.edit),
		};
	}

	/** The pointer shape, or null where the pointer belongs to the game. */
	get cursor(): Cursor | null {
		this.refresh();
		if (!this.pointerAt || (this.pressed === null && !this.covers(this.pointerAt))) return null;
		const id = this.pressed ?? this.hovered[0];
		if (id === undefined) return "default";
		const { value, disabled } = this.props(id);
		return value !== undefined && !disabled ? "text" : "default";
	}

	/** Call after changing the application state outside the handlers of the view. */
	update() {
		this.stale = true;
		this.unpainted = true;
	}

	/** Returns the same list until something changes, so a game can call this on every frame. */
	frame({ width, height }: Size): DisplayList {
		if (width !== this.size.width || height !== this.size.height) {
			this.size = { width, height };
			this.update();
		}
		if (this.unpainted) {
			this.refresh();
			this.unpainted = false;
			const internal: LayoutInternal = { resolve: this.resolve, nodes: this.tree.byId };
			this.painted = paint(
				this.tree.layout,
				this.layoutBoxes,
				(text, size, maxWidth, font) => this.textRun(text, size, maxWidth, font),
				this.options,
				internal,
			);
		}
		return this.painted;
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
		if (action === "down") {
			this.silence();
			this.spent = null;
			this.endComposing();
		}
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

	/**
	 * Send key presses and repetitions. Releases always belong to the game. The character of a key
	 * comes separately in `text`. Keys that an input method uses do not belong here.
	 */
	key(key: KeyInput): boolean {
		const again = key.repeat && this.spent?.code === key.code;
		this.spent = typesText(key) ? { code: key.code, pending: true } : null;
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
			if (this.edit && typesText(key)) {
				if (!again) this.spent = null;
				return true;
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

	/** Text for the edited field: typed, finished in an input method or pasted. */
	text(text: string): boolean {
		this.refresh();
		const { edit } = this;
		const dropped = this.spent?.pending === true;
		if (this.spent) this.spent.pending = false;
		if (!edit) return false;
		this.endComposing();
		const typed = dropped ? "" : this.typable(edit, text);
		if (typed !== "") this.change(edit, replaceSelection(edit, typed));
		return true;
	}

	/**
	 * Shows unfinished text of an input method, with the caret at an offset in it. Send "" when the
	 * composition is dropped. A finished one goes to `text`.
	 */
	compose(text: string, caret = text.length): boolean {
		this.refresh();
		this.spent = null;
		if (!this.edit) return false;
		const shown = this.typable(this.edit, text);
		this.composing = shown === "" ? null : { text: shown, caret: Math.min(caret, shown.length) };
		this.update();
		return true;
	}

	/** The selected text for the clipboard, or null. */
	copy(): string | null {
		this.refresh();
		return (this.edit && selectionOf(this.edit)) || null;
	}

	/** Like `copy`, and removes the text from the field. */
	cut(): string | null {
		const text = this.copy();
		if (text !== null) this.change(this.edit!, replaceSelection(this.edit!, ""));
		return text;
	}

	/** Call when something outside of the UI takes the keyboard. It commits the edited text. */
	blur() {
		this.refresh();
		this.focus(null);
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
		this.endComposing();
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

		const next = editKey(edit, key);
		if (next === null) return false;
		this.change(edit, next);
		return true;
	}

	private endComposing() {
		if (this.composing) this.update();
		this.composing = null;
	}

	private change(edit: Edit, next: Edit) {
		this.edit = next;
		this.update();
		if (next.text !== edit.text) this.props(this.focused!).onChange?.(next.text);
	}

	// The part of a text that fits in one line and that the font has.
	private typable(edit: Edit, text: string): string {
		const fits = (part: string) => this.paintable(replaceSelection(edit, part).text);
		const line = text.replace(/[\r\n]+/g, "");
		if (fits(line)) return line;
		const known = Array.from(line.normalize("NFC")).filter(char => this.paintable(char)).join("");
		return fits(known) ? known : "";
	}

	// The edit as it looks, with the unfinished text of an input method.
	private composed(edit: Edit): Edit {
		if (!this.composing) return edit;
		const { text, caret } = this.composing;
		const next = replaceSelection(edit, text), at = next.caret - text.length + caret;
		return { ...next, anchor: at, caret: at };
	}

	// Gives an edited text to the application. The field then shows what became of it.
	private commit() {
		const { edit, focused } = this;
		if (!edit || focused === null) return;
		this.composing = null;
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
		return (this.opened === null ? undefined : this.tree.node(this.opened)?.popup) ?? this.tree.layout.root;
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
		if (this.cachedTextCount > 8192) {
			this.infText = [];
			this.wrapText.clear();
			this.lastTextFont = -1;
			this.lastTextSize = -1;
			this.lastTextMap = null;
			this.cachedTextCount = 0;
		}
		const before = this.tree;
		const hinted = this.hint?.shown ? this.hint.id : null;
		this.tree = this.build(this.config.view(), this.opened, hinted);
		const tree = this.tree;
		// Only an edited field stays scrolled.
		if (this.scroll.size > 0) {
			for (const id of Array.from(this.scroll.keys())) {
				const node = tree.node(id);
				if (!node || (node.kind === "field" && id !== this.focused)) this.scroll.delete(id);
			}
		}
		this.syncEdit();
		this.layout();
		// The opener may be gone, disabled or hidden, and its popup with it.
		const popup = this.opened === null ? undefined : tree.node(this.opened)?.popup;
		if (popup === undefined || !this.hasBox(popup)) this.opened = null;

		let changed = false;
		if (this.pressed !== null && !this.hasBox(this.pressed)) {
			this.release();
			changed = true;
		}
		let focus = this.focused;
		if (focus !== null && (!this.hasBox(focus) || !this.focusable(focus))) focus = null;
		const autofocus = tree.autofocus;
		if (autofocus.length === 1) {
			const id = autofocus[0]!;
			if (this.hasBox(id) && !before.has(id) && this.focusable(id)) focus = id;
		} else if (autofocus.length > 1) {
			for (let i = 0; i < this.layoutBoxes.length; i++) {
				const id = this.layoutBoxes[i]!.id;
				if (this.props(id).autofocus && !before.has(id) && this.focusable(id)) focus = id;
			}
		}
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
		const node = id === null ? undefined : this.tree.node(id);
		if (id === null || node?.kind !== "field" || !this.focusable(id)) {
			this.edit = null;
			this.composing = null;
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
	private followCaret(from: Edit): boolean {
		const id = this.focused!, box = this.box(id), edit = this.composed(from);
		const { width } = contentRect(box.rect, this.style(id));
		const x = overshoot(caretX(this.line(edit).run, edit.caret), 0, box.scroll.x, width);
		return this.scrollBy(id, { x, y: 0 }).x !== 0;
	}

	private infMap(font: number, size: number): Map<string, TextRun> {
		if (font === this.lastTextFont && size === this.lastTextSize && this.lastTextMap !== null)
			return this.lastTextMap;
		let bySize = this.infText[font];
		if (!bySize) {
			bySize = new Map();
			this.infText[font] = bySize;
		}
		let map = bySize.get(size);
		if (!map) {
			map = new Map();
			bySize.set(size, map);
		}
		this.lastTextFont = font;
		this.lastTextSize = size;
		this.lastTextMap = map;
		return map;
	}

	private textRun(text: string, size: number, maxWidth: number, font: number): TextRun {
		const map = this.infMap(font, size);
		if (maxWidth === Infinity) {
			let run = map.get(text);
			if (run === undefined) {
				run = this.config.text(text, size, Infinity, font);
				map.set(text, run);
				this.cachedTextCount++;
			}
			return run;
		}
		const inf = map.get(text);
		if (inf !== undefined && inf.width <= maxWidth) return inf;
		const key = font + "\0" + size + "\0" + maxWidth + "\0" + text;
		let run = this.wrapText.get(key);
		if (run === undefined) {
			run = this.config.text(text, size, maxWidth, font);
			this.wrapText.set(key, run);
			this.cachedTextCount++;
		}
		return run;
	}

	private layout() {
		const tree = this.tree;
		let states: Record<string, StyleState> | undefined;
		const stateFor = (id: number): StyleState => {
			if (!states) states = {};
			let s = states[id];
			if (!s) {
				s = { hover: false, focus: false, active: false, disabled: false };
				states[id] = s;
			}
			return s;
		};
		for (let i = 0; i < this.hovered.length; i++) {
			const id = this.hovered[i]!;
			if (tree.has(id)) stateFor(id).hover = true;
		}
		for (let i = 0; i < this.active.length; i++) {
			const id = this.active[i]!;
			if (tree.has(id)) stateFor(id).active = true;
		}
		if (this.focused !== null && tree.has(this.focused)) stateFor(this.focused).focus = true;
		const disabled = tree.disabled;
		for (let i = 0; i < disabled.length; i++) stateFor(disabled[i]!).disabled = true;

		let scroll: Record<string, Point> | undefined;
		if (this.scroll.size > 0) {
			scroll = {};
			for (const [id, at] of this.scroll) scroll[id] = at;
		}
		const opts: LayoutOptions = { theme: this.config.theme?.() ?? 0 };
		if (states) opts.states = states;
		if (scroll) opts.scroll = scroll;
		this.options = opts;
		if (this.edit && this.focused !== null) {
			const { text, anchor, caret } = this.composed(this.edit);
			opts.edit = { id: this.focused, text, anchor, caret };
			if (this.composing) {
				const start = Math.min(this.edit.anchor, this.edit.caret);
				opts.edit.composed = { start, end: start + this.composing.text.length };
			}
		}
		const measure = (text: string, size: number, maxWidth: number, font: number) => {
			const { width, height } = this.textRun(text, size, maxWidth, font);
			return { width, height };
		};
		const internal: LayoutInternal = { resolve: this.resolve, nodes: tree.byId };
		const boxes = computeLayout(tree.layout, this.size, measure, this.options, internal);
		this.layoutBoxes = boxes;
		let maxId = -1;
		for (let i = 0; i < boxes.length; i++) {
			const id = boxes[i]!.id;
			if (id > maxId) maxId = id;
		}
		if (maxId >= 0 && maxId < 65536 && maxId <= boxes.length * 4) {
			const table = new Array<LayoutBox | undefined>(maxId + 1);
			for (let i = 0; i < boxes.length; i++) {
				const b = boxes[i]!;
				table[b.id] = b;
			}
			this.boxTable = table;
			this.boxMap = null;
		} else {
			const map = new Map<number, LayoutBox>();
			for (let i = 0; i < boxes.length; i++) {
				const b = boxes[i]!;
				map.set(b.id, b);
			}
			this.boxTable = null;
			this.boxMap = map;
		}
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

	private hasBox(id: number): boolean {
		return this.boxTable ? this.boxTable[id] !== undefined : this.boxMap !== null && this.boxMap.has(id);
	}
	private box(id: number): LayoutBox {
		return (this.boxTable ? this.boxTable[id] : this.boxMap?.get(id))!;
	}
	private props(id: number) { return this.tree.element(id)!.props; }
	private parent(id: number) { return this.tree.parent(id); }

	private style(id: number) {
		return this.resolve(this.tree.node(id)!.style, this.options.states?.[id], this.options.theme);
	}

	private dragPoint(id: number, point: Point): DragPoint {
		const { x, y, width, height } = contentRect(this.box(id).rect, this.style(id));
		return { x: point.x - x, y: point.y - y, width, height };
	}
}
