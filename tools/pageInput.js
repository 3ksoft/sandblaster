// Helpers for the scripts that pageCheck.ts runs on a page. They are put into the same function, so
// they need no imports. __input() comes from frames.ts and sends trusted events.
const passed = [];
const check = (what, actual, expected) => {
	const [a, b] = [actual, expected].map(value => JSON.stringify(value));
	if (a !== b) throw Error(`${what}: ${a} instead of ${b}`);
	passed.push(what);
};
const sleep = ms => new Promise(done => setTimeout(done, ms));

let buttons = 0;
const mouse = (type, [x, y], button = "left") => {
	const bit = { left: 1, right: 2 }[button];
	if (type === "mousePressed") buttons |= bit;
	if (type === "mouseReleased") buttons &= ~bit;
	// Native controls follow a drag only when a move names the button that is down.
	if (type === "mouseMoved") button = buttons & 1 ? "left" : buttons & 2 ? "right" : "none";
	return __input("dispatchMouseEvent", { type, x, y, button, buttons, clickCount: 1 });
};
const click = async (at, button) => {
	await mouse("mouseMoved", at);
	await mouse("mousePressed", at, button);
	await mouse("mouseReleased", at, button);
};

const codes = {
	Backspace: 8, Tab: 9, Enter: 13, Escape: 27, " ": 32, End: 35, Home: 36,
	ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, F2: 113,
	",": 188, "-": 189, ".": 190,
};
const key = async (name, ctrl = false) => {
	const typed = name.length === 1 && !ctrl;
	const event = {
		key: name, code: name === " " ? "Space" : /^\d$/.test(name) ? "Digit" + name : name.length === 1 ? "Key" + name.toUpperCase() : name,
		windowsVirtualKeyCode: codes[name] ?? name.toUpperCase().charCodeAt(0), modifiers: ctrl ? 2 : 0,
	};
	await __input("dispatchKeyEvent", { type: typed ? "keyDown" : "rawKeyDown", ...event, ...(typed && { text: name }) });
	await __input("dispatchKeyEvent", { type: "keyUp", ...event });
};
const type = async text => { for (const letter of text) await key(letter); };
const compose = text => __input("imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
