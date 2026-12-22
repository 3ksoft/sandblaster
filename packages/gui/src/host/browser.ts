import type { Ui } from "../view/index.js";

export interface AttachOptions {
	/**
	 * Draws the UI, for a page that draws only when something changes. It runs at most once per
	 * animation frame. A game leaves it out and draws `ui.frame()` in its own frame.
	 */
	redraw?: () => void;
}

export interface Attached {
	/** Call instead of `ui.update()`, after changing the state outside the handlers of the view. */
	update(): void;
	/** Removes the listeners and the hidden input. */
	detach(): void;
}

// One notch of a wheel that reports lines or pages, in pixels.
const wheelUnits = [1, 16, 800];

// Another field on the page that the keyboard belongs to.
function takesText(target: EventTarget | null) {
	return target instanceof HTMLElement &&
		(target.isContentEditable || target.matches("input, textarea, select"));
}

/**
 * Connects a UI to a canvas. The canvas needs `touch-action: none` in CSS, and the UI spans all of
 * it. The listeners run before the ones that a game has on `window`, and stop the events that the
 * UI took, so the game needs no changes. Key releases always reach the game.
 *
 * While a field is edited, a hidden input has the focus of the page. It collects typed characters,
 * compositions and the clipboard for the engine. A game that ignores keys typed into inputs
 * ignores these too.
 */
export function attach(ui: Ui, canvas: HTMLCanvasElement, { redraw }: AttachOptions = {}): Attached {
	const input = document.createElement("input");
	// Below 16 px Safari on iOS zooms in on focus. The input must stay rendered to get focus.
	input.style.cssText = "position:fixed;left:0;top:0;width:1px;height:16px;padding:0;border:0;" +
		"font-size:16px;opacity:0;pointer-events:none";
	Object.assign(input, { type: "text", autocomplete: "off", spellcheck: false, tabIndex: -1 });
	input.setAttribute("autocapitalize", "off");
	document.body.append(input);

	const listening = new AbortController();
	const { signal } = listening;
	const before = { capture: true, signal };
	let timer = 0, queued = 0;
	// Whether the main button is down, and whether the UI took the press.
	let held = false, taken = false;
	let composing = false, syncing = false;
	// The cursor of the game while the UI shows its own.
	let gameCursor: string | null = null;

	function react() {
		clearTimeout(timer);
		const wait = ui.tick(performance.now());
		if (wait !== null) timer = window.setTimeout(react, wait);
		syncCursor();
		syncInput();
		if (redraw && ui.dirty && !queued) queued = requestAnimationFrame(() => {
			queued = 0;
			redraw();
		});
	}

	function syncCursor() {
		const { cursor } = ui;
		if (cursor === null) {
			if (gameCursor !== null) canvas.style.cursor = gameCursor;
			gameCursor = null;
		} else {
			gameCursor ??= canvas.style.cursor;
			if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
		}
	}

	function syncInput() {
		const { editing } = ui;
		const focused = document.activeElement === input;
		syncing = true;
		if (!editing) {
			if (focused) input.blur();
		} else {
			// Input methods open their window next to the input.
			const { left, top } = canvas.getBoundingClientRect();
			input.style.left = left + editing.caret.x + "px";
			input.style.top = top + editing.caret.y + "px";
			input.style.height = editing.caret.height + "px";
			if (!focused) input.focus({ preventScroll: true });
			// Safari sends "copy" only when the input has something selected.
			if (!composing) {
				if (input.value !== editing.selected) input.value = editing.selected;
				input.select();
			}
		}
		syncing = false;
	}

	function pointer(e: PointerEvent) {
		if (!e.isPrimary) return;
		// The browser sends down and up only for the first and the last button.
		const down = e.type !== "pointercancel" && (e.buttons & 1) !== 0;
		const action = e.type === "pointercancel" || e.type === "pointerleave" ? "cancel"
			: down === held ? "move" : down ? "down" : "up";
		if (e.type === "pointerleave" && held) return;
		held = action === "cancel" ? false : down;
		if (action === "down" && composing) {
			// Finishes the composition in the field that it began in.
			syncing = true;
			input.blur();
			syncing = false;
		}
		const used = ui.pointer(action, { x: e.offsetX, y: e.offsetY });
		if (action === "down") {
			taken = used;
			if (used) {
				canvas.setPointerCapture(e.pointerId);
				// Another field on the page would keep the keyboard, see mousedown below.
				const { activeElement } = document;
				if (activeElement !== input && takesText(activeElement)) (activeElement as HTMLElement).blur();
			}
		} else if (e.type === "pointerdown") taken = used;
		if (used) e.stopPropagation();
		react();
	}
	for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel", "pointerleave"] as const)
		canvas.addEventListener(type, pointer, before);

	// The older events of the same press.
	for (const type of ["mousedown", "mouseup", "click", "dblclick", "auxclick", "contextmenu"] as const) {
		canvas.addEventListener(type, e => {
			if (!taken) return;
			e.stopPropagation();
			// A press on a canvas would take the focus away from the hidden input.
			if (type === "mousedown" || type === "contextmenu") e.preventDefault();
		}, before);
	}

	canvas.addEventListener("wheel", e => {
		// The browser zooms the page with Ctrl.
		if (e.ctrlKey) return;
		const unit = wheelUnits[e.deltaMode] ?? 1;
		if (ui.wheel({ x: e.offsetX, y: e.offsetY }, { x: e.deltaX * unit, y: e.deltaY * unit })) {
			e.stopPropagation();
			e.preventDefault();
		}
		react();
	}, { ...before, passive: false });

	window.addEventListener("keydown", e => {
		if (e.target !== input && takesText(e.target)) return;
		// An input method uses the key. Safari ends the composition before the Enter that confirmed
		// it, and only the code 229 gives it away.
		if (e.isComposing || e.keyCode === 229) {
			if (e.target === input) e.stopPropagation();
			return;
		}
		const typing = ui.editing !== null;
		if (ui.key(e)) {
			e.stopPropagation();
			// Characters, the clipboard and shortcuts of the browser come from the default action.
			const character = typing && (e.key.length === 1 || e.key === "Dead");
			if (!character && !e.ctrlKey && !e.metaKey && !/^F(5|11|12)$/.test(e.code)) e.preventDefault();
		}
		react();
	}, before);

	input.addEventListener("beforeinput", e => {
		if (e.isComposing || e.inputType === "insertCompositionText") return;
		// The engine does the editing, and the input keeps only the selection.
		e.preventDefault();
		if (e.data) ui.text(e.data);
		react();
	}, { signal });
	input.addEventListener("compositionstart", () => { composing = true; }, { signal });
	input.addEventListener("input", e => {
		if (!composing) return;
		ui.compose(input.value, input.selectionStart ?? input.value.length);
		react();
	}, { signal });
	input.addEventListener("compositionend", e => {
		composing = false;
		if (e.data) ui.text(e.data);
		else ui.compose("");
		react();
	}, { signal });

	for (const type of ["copy", "cut"] as const) {
		input.addEventListener(type, e => {
			const text = type === "copy" ? ui.copy() : ui.cut();
			if (text !== null) e.clipboardData?.setData("text/plain", text);
			e.preventDefault();
			react();
		}, { signal });
	}
	input.addEventListener("paste", e => {
		e.preventDefault();
		ui.text(e.clipboardData?.getData("text/plain") ?? "");
		react();
	}, { signal });
	input.addEventListener("blur", () => {
		// The focus comes back with the window, but another element keeps it.
		if (syncing || !document.hasFocus()) return;
		ui.blur();
		react();
	}, { signal });

	react();
	return {
		update() {
			ui.update();
			react();
		},
		detach() {
			listening.abort();
			clearTimeout(timer);
			cancelAnimationFrame(queued);
			if (gameCursor !== null) canvas.style.cursor = gameCursor;
			input.remove();
		},
	};
}
