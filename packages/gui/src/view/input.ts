/**
 * A navigation event of any player, from a gamepad or a keyboard. The engine moves focus with the
 * directions, "next" and "previous", and presses with "confirm". The rest is for `onNav`.
 */
export type Nav =
	| "up" | "down" | "left" | "right" | "next" | "previous" | "confirm" | "back"
	| "alt" | "tabPrev" | "tabNext" | "close" | "skip";

/** A key press or its repetition. A DOM KeyboardEvent fits as it is. */
export interface KeyInput {
	/** Physical key, such as "KeyW" or "F2". */
	code: string;
	/** The character it types, or the name of the key. */
	key: string;
	shiftKey: boolean;
	ctrlKey: boolean;
	altKey: boolean;
	metaKey: boolean;
	repeat: boolean;
}

const codes: Record<string, Nav> = {
	ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
	Enter: "confirm", NumpadEnter: "confirm", Space: "confirm", Escape: "back",
};

export function hasModifier({ ctrlKey, altKey, metaKey }: KeyInput) {
	return ctrlKey || altKey || metaKey;
}

// Whether the key press types a character, which the host then sends as text.
export function typesText({ key, ctrlKey, altKey, metaKey }: KeyInput): boolean {
	if (key.length !== 1 || metaKey) return false;
	// Windows reports AltGr as Ctrl with Alt. Option on macOS types letters outside ASCII.
	return ctrlKey ? altKey : !altKey || key > "~";
}

export function navOf(key: KeyInput): Nav | null {
	if (hasModifier(key)) return null;
	if (key.code === "Tab") return key.shiftKey ? "previous" : "next";
	return codes[key.code] ?? null;
}
