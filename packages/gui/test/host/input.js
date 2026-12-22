// Helpers for overlay.js and modal.js. run.ts puts them into one async function on the demo page.
// __input() comes from tools/frames.ts and sends trusted events.
const { ui, tuning, host } = window.gui;
const canvas = document.querySelector("canvas");
const passed = [];
const check = (what, actual, expected) => {
	const [a, b] = [actual, expected].map(value => JSON.stringify(value));
	if (a !== b) throw Error(`${what}: ${a} instead of ${b}`);
	passed.push(what);
};
const sleep = ms => new Promise(done => setTimeout(done, ms));
const value = name => tuning.settings.find(setting => setting.name === name).value;

const place = (key, across = 0.5) => {
	const { x, y, width, height } = ui.boxes.find(box => ui.element(box.id).key === key).rect;
	return [x + across * width, y + height / 2];
};
let buttons = 0;
const mouse = (type, [x, y], button = "left") => {
	const bit = { left: 1, right: 2 }[button];
	if (type === "mousePressed") buttons |= bit;
	if (type === "mouseReleased") buttons &= ~bit;
	return __input("dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : button, buttons, clickCount: 1 });
};
const click = async (at, button) => {
	await mouse("mouseMoved", at);
	await mouse("mousePressed", at, button);
	await mouse("mouseReleased", at, button);
};

const codes = {
	Backspace: 8, Tab: 9, Enter: 13, Escape: 27, " ": 32, End: 35, Home: 36,
	ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
};
const key = async (name, ctrl = false) => {
	const typed = name.length === 1 && !ctrl;
	const event = {
		key: name, code: name === " " ? "Space" : name.length === 1 ? "Key" + name.toUpperCase() : name,
		windowsVirtualKeyCode: codes[name] ?? name.toUpperCase().charCodeAt(0), modifiers: ctrl ? 2 : 0,
	};
	await __input("dispatchKeyEvent", { type: typed ? "keyDown" : "rawKeyDown", ...event, ...(typed && { text: name }) });
	await __input("dispatchKeyEvent", { type: "keyUp", ...event });
};
const type = async text => { for (const letter of text) await key(letter); };
const compose = text => __input("imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
