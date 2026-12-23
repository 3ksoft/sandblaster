import type { Setting, Value } from "../schema/tuning.js";
import type { AnyTuning, TuningSection } from "./model.js";
import { formatNumber, formatValue, parseNumber } from "./numbers.js";
import { copy, same } from "./paths.js";

export interface TuningPanelOptions {
	/** The upper corner of the window. */
	side?: "left" | "right";
	/** `KeyboardEvent.code` of the key that shows and hides the panel. */
	shortcut?: string;
}

// The styles come first in the head, so the ones of a game win. The IDs are the same as in the
// panels that games had before.
const styles = `
:where(#tuning, #tuning *, #tuning-toggle) { box-sizing: border-box; margin: 0; padding: 0; }
#tuning {
	position: fixed; top: 12px; z-index: 35; width: 330px; max-height: calc(100vh - 24px);
	display: flex; flex-direction: column; border-radius: 12px;
	background: rgba(20, 16, 30, 0.86); backdrop-filter: blur(6px); color: #f4eef8;
	font-size: 12px; font-variant-numeric: tabular-nums; user-select: none;
}
#tuning:where(.left) { left: 14px; }
#tuning:where(.right) { right: 14px; }
#tuning .head { display: flex; align-items: center; gap: 6px; padding: 8px 10px 6px 12px; }
#tuning .head b { font-size: 14px; letter-spacing: 0.02em; }
#tuning .count { flex: 1; color: #ffd36b; font-size: 11px; }
#tuning button, #tuning-toggle {
	font: inherit; color: inherit; border: 0; border-radius: 6px; padding: 2px 8px;
	background: rgba(255, 255, 255, 0.1); cursor: pointer;
}
#tuning button:hover, #tuning-toggle:hover { background: rgba(255, 255, 255, 0.2); }
#tuning input, #tuning select { font: inherit; color: inherit; user-select: text; }
#tuning .filter {
	margin: 0 10px 6px 12px; padding: 3px 8px; border: 0; border-radius: 6px;
	background: rgba(255, 255, 255, 0.08); outline: none;
}
#tuning .body { overflow-y: auto; padding: 0 8px 4px 12px; }
#tuning summary { cursor: pointer; padding: 3px 0; font-weight: 600; opacity: 0.85; }
#tuning summary .n { margin-left: 6px; color: #ffd36b; font-weight: 400; }
#tuning details[open] { padding-bottom: 4px; }
#tuning .row {
	display: grid; grid-template-columns: 118px 1fr 58px 16px; align-items: center; gap: 6px; min-height: 21px;
}
#tuning .row label { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; opacity: 0.75; cursor: help; }
#tuning .row.changed label { color: #ffd36b; opacity: 1; }
#tuning .badge { margin-left: 4px; font-style: normal; font-size: 10px; opacity: 0.55; }
#tuning .row input[type="range"] { width: 100%; min-width: 0; accent-color: #ffd36b; }
#tuning .row input[type="text"], #tuning .row select {
	width: 100%; min-width: 0; padding: 1px 4px; border: 0; border-radius: 4px;
	background: rgba(255, 255, 255, 0.08); outline: none;
}
#tuning .row select option { background: #241c33; }
#tuning .row input[type="text"]:focus { background: rgba(255, 211, 107, 0.18); }
#tuning .row .wide { grid-column: 2 / 4; }
#tuning .row .multi { display: flex; gap: 4px; }
#tuning .row input[type="checkbox"] { justify-self: start; accent-color: #ffd36b; }
#tuning .undo { visibility: hidden; padding: 0; background: none; opacity: 0.7; }
#tuning .row.changed .undo { visibility: visible; }
#tuning .foot { display: flex; flex-wrap: wrap; gap: 6px; padding: 6px 10px 9px 12px; }
#tuning .foot button.hint { background: rgba(255, 211, 107, 0.35); }
#tuning-toggle {
	position: fixed; bottom: 12px; z-index: 35; padding: 4px 12px; border-radius: 999px;
	background: rgba(24, 18, 36, 0.72); color: #f4eef8; font-size: 13px;
}
#tuning-toggle:where(.left) { left: 14px; }
#tuning-toggle:where(.right) { right: 14px; }
#tuning.hidden, #tuning-toggle.hidden, #tuning .row.hidden, #tuning .sec.hidden { display: none; }
`;

/** Adds the panel to the page, and returns a function that removes it. */
export function showTuning(tuning: AnyTuning, { side = "right", shortcut = "F2" }: TuningPanelOptions = {}): () => void {
	const listening = new AbortController();
	const { signal } = listening;
	const key = shortcut.replace(/^Key|^Digit/, "");
	const style = element("style", {}, styles);
	document.head.prepend(style);

	const toggle = button("", `Tuning panel (${key})`, () => { tuning.isOpen = true; });
	toggle.id = "tuning-toggle";
	const count = element("span", { class: "count" });
	const filter = element("input", { class: "filter", type: "search", placeholder: "filter…", spellcheck: "false" });
	filter.addEventListener("input", () => { tuning.filter = filter.value; });
	filter.addEventListener("keydown", e => {
		if (e.key !== "Escape") return;
		tuning.filter = "";
		filter.blur();
	});

	const sections = tuning.sections.map(section => showSection(tuning, section));
	const actions = tuning.actions.map(({ label, hint, kind, run }) => ({ kind, node: button(label, hint, run) }));
	const root = element("div", { id: "tuning" }, [
		element("div", { class: "head" }, [
			element("b", {}, "Tuning"), count,
			button("Copy", "Copy the changed values, for pasting into the code", copyChanges),
			button("Reset", "Go back to the values from the code", () => {
				const { length } = tuning.changed;
				tuning.reset();
				say(length ? `${length} reset` : "nothing changed");
			}),
			button("×", `Hide (${key})`, () => { tuning.isOpen = false; }),
		]),
		filter,
		element("div", { class: "body" }, sections.map(({ node }) => node)),
		...actions.length ? [element("div", { class: "foot" }, actions.map(({ node }) => node))] : [],
	]);
	for (const node of [root, toggle]) {
		// Games ignore the pointer over elements with this attribute.
		node.dataset.ui = "";
		node.classList.add(side);
	}

	// A message takes the place of the count for a moment.
	let message = "", messageTimer = 0;
	function say(text: string) {
		message = text;
		clearTimeout(messageTimer);
		messageTimer = window.setTimeout(() => {
			message = "";
			update();
		}, 1800);
		update();
	}

	async function copyChanges() {
		const { length } = tuning.changed, { text } = tuning;
		if (!length) return say("nothing changed");
		try {
			await navigator.clipboard.writeText(text);
			say(`${length} copied`);
		} catch {
			// Also where there is no clipboard, such as on a page without HTTPS.
			console.log(text);
			say("clipboard blocked, see the console");
		}
	}

	function update() {
		const { length } = tuning.changed;
		const changed = length ? `${length} changed` : "";
		setText(count, message || changed);
		setText(toggle, "⚙ Tuning" + (changed && " · " + changed));
		if (filter.value !== tuning.filter) filter.value = tuning.filter;
		root.classList.toggle("hidden", !tuning.isOpen);
		toggle.classList.toggle("hidden", tuning.isOpen);
		// Lets a game move its own things out of the way.
		document.body.classList.toggle("tuning-open", tuning.isOpen);
		for (const section of sections) section.update();
		for (const { kind, node } of actions) node.classList.toggle("hint", kind !== undefined && tuning.isWaiting(kind));
	}

	// The game keeps the keyboard: sliders, buttons and checkboxes give the focus back after a click.
	// Fields hold it until Enter or Escape, and what is typed there does not reach the game.
	root.addEventListener("pointerup", ({ target }) => {
		if (target instanceof HTMLButtonElement || target instanceof HTMLInputElement && ["range", "checkbox"].includes(target.type))
			setTimeout(() => target.blur(), 0);
	});
	root.addEventListener("keydown", e => {
		if (e.target instanceof HTMLInputElement && ["text", "search"].includes(e.target.type)) e.stopPropagation();
	});
	window.addEventListener("keydown", e => {
		if (e.code !== shortcut) return;
		e.preventDefault();
		if (!e.repeat) tuning.isOpen = !tuning.isOpen;
	}, { capture: true, signal });

	const polling = window.setInterval(() => tuning.refresh(), 500);
	const unsubscribe = tuning.subscribe(update);
	update();
	document.body.append(root, toggle);
	return () => {
		listening.abort();
		unsubscribe();
		clearInterval(polling);
		clearTimeout(messageTimer);
		for (const node of [style, root, toggle]) node.remove();
		document.body.classList.remove("tuning-open");
	};
}

function showSection(tuning: AnyTuning, section: TuningSection) {
	const count = element("span", { class: "n" });
	const rows = section.settings.map(setting => showSetting(tuning, setting));
	const node = element("details", { class: "sec" }, [
		element("summary", { title: section.comment }, [section.name, count]),
		...rows.map(({ node }) => node),
	]);
	// It also comes after update() has opened or closed the section.
	node.addEventListener("toggle", () => {
		if (node.open !== tuning.isSectionOpen(section)) tuning.toggleSection(section);
	});
	let filter = "";
	return { node, update() {
		const changed = section.settings.filter(setting => tuning.isChanged(setting)).length;
		setText(count, changed ? String(changed) : "");
		if (tuning.filter !== filter) {
			filter = tuning.filter;
			const found = section.settings.map(setting => tuning.isFound(setting));
			node.classList.toggle("hidden", !found.includes(true));
			rows.forEach(({ node }, k) => node.classList.toggle("hidden", !found[k]));
		}
		node.open = tuning.isSectionOpen(section);
		for (const row of rows) row.update();
	} };
}

function showSetting(tuning: AnyTuning, setting: Setting) {
	const { path, label, comment, initial, kind } = setting;
	const { badge, hint = "" } = tuning.kinds[kind ?? ""] ?? {};
	const { nodes, show } = showControl(tuning, setting);
	const undo = button("↺", `Back to ${formatValue(initial)}`, () => tuning.reset([setting]));
	undo.classList.add("undo");
	const node = element("div", { class: "row" }, [
		element("label", { title: path + (comment && "\n\n" + comment) },
			[label, ...badge ? [element("i", { class: "badge", title: hint }, badge)] : []]),
		...nodes, undo,
	]);
	// A game can have hundreds of rows, and dragging a slider changes one of them many times.
	let shown: Value | undefined;
	return { node, update() {
		const value = tuning.value(setting);
		if (same(value, shown)) return;
		shown = copy(value);
		show(value);
		node.classList.toggle("changed", tuning.isChanged(setting));
	} };
}

function showControl(tuning: AnyTuning, setting: Setting): { nodes: HTMLElement[]; show: (value: Value) => void } {
	const { initial, options } = setting;
	if (typeof initial === "boolean") {
		const box = element("input", { type: "checkbox" });
		box.addEventListener("change", () => tuning.set(setting, box.checked));
		return { nodes: [box, element("span")], show: value => { box.checked = value === true; } };
	}
	if (typeof initial === "string") {
		const list = element("select", { class: "wide" }, (options ?? [initial]).map(option => element("option", { value: option }, option)));
		list.addEventListener("change", () => {
			tuning.set(setting, list.value);
			list.blur();
		});
		return { nodes: [list], show: value => { list.value = String(value); } };
	}
	if (Array.isArray(initial)) {
		const fields = initial.map((_, k) => numberField(number => tuning.setItem(setting, k, number)));
		return {
			nodes: [element("div", { class: "wide multi" }, fields.map(({ node }) => node))],
			show: value => fields.forEach((field, k) => field.show((value as number[])[k]!)),
		};
	}
	const slider = element("input", { type: "range" });
	slider.addEventListener("input", () => tuning.slide(setting, slider.valueAsNumber));
	const field = numberField(number => tuning.set(setting, number));
	return { nodes: [slider, field.node], show: value => {
		const [min, max, step] = tuning.range(setting);
		Object.assign(slider, { min, max, step, value });
		field.show(value as number);
	} };
}

function numberField(change: (number: number) => void) {
	const node = element("input", { type: "text", inputmode: "decimal", spellcheck: "false" });
	let shown = "";
	const show = (number: number) => {
		shown = formatNumber(number);
		if (document.activeElement !== node) node.value = shown;
	};
	node.addEventListener("focus", () => node.select());
	node.addEventListener("change", () => {
		const number = parseNumber(node.value);
		if (number !== null) change(number);
	});
	node.addEventListener("blur", () => { node.value = shown; });
	node.addEventListener("keydown", e => {
		if (e.key === "Escape") node.value = shown;
		if (e.key === "Escape" || e.key === "Enter") node.blur();
	});
	return { node, show };
}

// Setting the same text again would still cost a layout.
function setText(node: HTMLElement, text: string) { if (node.textContent !== text) node.textContent = text; }

function button(text: string, title: string, click: () => void) {
	const node = element("button", { type: "button", title }, text);
	node.addEventListener("click", click);
	return node;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, attributes: Record<string, string> = {},
	children: string | readonly (Node | string)[] = []): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	for (const name in attributes) node.setAttribute(name, attributes[name]!);
	node.append(...typeof children === "string" ? [children] : children);
	return node;
}
