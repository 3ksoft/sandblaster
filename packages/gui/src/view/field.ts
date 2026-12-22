import type { KeyInput } from "./input.js";

// Editing of the focused field. Offsets count UTF-16 units and never split a letter from the
// combining marks after it. The selection reaches from the anchor to the caret.
export interface Edit {
	text: string;
	/** The text that Escape brings back. */
	base: string;
	anchor: number;
	caret: number;
}

// Everything is selected at first, so typing replaces the old text.
export function startEdit(text: string): Edit {
	return { text, base: text, anchor: 0, caret: text.length };
}

export function selectionOf({ text, anchor, caret }: Edit): string {
	return text.slice(Math.min(anchor, caret), Math.max(anchor, caret));
}

export function replaceSelection({ text, base, anchor, caret }: Edit, insert: string): Edit {
	const start = Math.min(anchor, caret), at = start + insert.length;
	return { text: text.slice(0, start) + insert + text.slice(Math.max(anchor, caret)), base, anchor: at, caret: at };
}

function isMark(code: number) { return code >= 0x300 && code <= 0x36f; }

function letter(text: string, from: number, by: -1 | 1) {
	let at = from + by;
	while (at > 0 && at < text.length && isMark(text.charCodeAt(at))) at += by;
	return Math.max(0, Math.min(at, text.length));
}

// To the start of a word, like Ctrl with an arrow on Linux and Windows.
function word(text: string, from: number, by: -1 | 1) {
	let at = from;
	if (by < 0) {
		while (at > 0 && text[at - 1] === " ") at--;
		while (at > 0 && text[at - 1] !== " ") at--;
	} else {
		while (at < text.length && text[at] !== " ") at++;
		while (at < text.length && text[at] === " ") at++;
	}
	return at;
}

// Returns null for a key that does not edit. Characters come separately, as text.
export function editKey(edit: Edit, key: KeyInput): Edit | null {
	const { text, base, anchor, caret } = edit;
	const start = Math.min(anchor, caret), end = Math.max(anchor, caret);
	const selected = start < end;
	const move = (to: number): Edit => ({ text, base, caret: to, anchor: key.shiftKey ? anchor : to });
	const toward = (by: -1 | 1) => {
		if (key.metaKey) return by < 0 ? 0 : text.length;
		return key.ctrlKey || key.altKey ? word(text, caret, by) : letter(text, caret, by);
	};
	// By name, as the numeric keypad also has these keys.
	switch (key.key) {
		case "ArrowLeft": return move(selected && !key.shiftKey ? start : toward(-1));
		case "ArrowRight": return move(selected && !key.shiftKey ? end : toward(1));
		case "Home": return move(0);
		case "End": return move(text.length);
		case "Backspace": case "Delete": {
			const other = selected ? anchor : toward(key.key === "Backspace" ? -1 : 1);
			return replaceSelection({ text, base, anchor: other, caret }, "");
		}
	}
	const all = (key.ctrlKey || key.metaKey) && key.key.toLowerCase() === "a";
	return all ? { text, base, anchor: 0, caret: text.length } : null;
}
