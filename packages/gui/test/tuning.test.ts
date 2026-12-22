import { expect, test } from "bun:test";
import { styles } from "../examples/styles.js";
import { Tuning, tuningState } from "../examples/tuning.js";
import { Ui } from "../src/view/index.js";

function open() {
	const state = tuningState();
	const ui = new Ui({
		view: () => Tuning({ state }),
		styles,
		text: (str, size) => ({ width: str.length * size * 0.6, height: size, lines: [] }),
		input: "overlay",
	});
	const frame = () => { ui.frame({ width: 640, height: 720 }); };
	frame();
	const rect = (key: string) => ui.boxes.find(box => ui.element(box.id)!.key === key)?.rect;
	const click = (key: string, across = 0.5, down = 0.5) => {
		const { x, y, width, height } = rect(key)!;
		for (const action of ["down", "up"] as const) ui.pointer(action, { x: x + across * width, y: y + down * height });
		frame();
	};
	// The header is as high as a folded section.
	const toggle = (section: string) => click(section, 0.5, 16 / rect(section)!.height);
	const type = (...keys: string[]) => {
		const taken = keys.map(key => {
			const taken = ui.key({ code: key, key, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, repeat: false });
			if (key.length === 1) ui.text(key);
			return taken;
		});
		frame();
		return taken;
	};
	const value = (name: string) => state.settings.find(setting => setting.name === name)!.value;
	const texts = () => ui.boxes.flatMap(({ id }) => {
		const { children } = ui.element(id)!.props;
		return typeof children === "string" && children !== "" ? [children] : [];
	});
	const rows = () => state.settings.filter(({ name }) => rect(name)).map(({ name }) => name).join(" ");
	return { state, ui, rect, click, toggle, type, value, texts, rows };
}

test("a section folds and unfolds, and the ones below move", () => {
	const { state, rect, toggle, rows } = open();
	expect(rows()).toBe("gravity wind solver paused speed jump doubleJump coyoteTime");
	const { y, height } = rect("world")!;
	toggle("world");
	expect([rows(), state.folded]).toEqual(["speed jump doubleJump coyoteTime", ["camera", "world"]]);
	expect(rect("world")).toMatchObject({ y, height: 32 });
	expect(rect("player")!.y).toBe(y + 32 + 4);
	toggle("camera");
	toggle("world");
	expect([rows(), rect("world")!.height]).toEqual([state.settings.map(({ name }) => name).join(" "), height]);
});

test("the filter shows matching settings from all sections and Escape clears it", () => {
	const { state, click, type, rows, texts } = open();
	click("filter");
	expect(type("j", "u", "m", "p")).toEqual([true, true, true, true]);
	expect([state.filter, rows()]).toEqual(["jump", "jump doubleJump"]);
	type("Escape");
	expect([state.filter, rows()]).toEqual(["", "gravity wind solver paused speed jump doubleJump coyoteTime"]);
	// A folded section opens for a match in its name.
	type("c", "a", "m", "e", "r", "a", ".");
	expect(rows()).toBe("zoom follow shake");
	type("x");
	expect([rows(), texts().includes("Nothing matches the filter")]).toEqual(["", true]);
	// The first Escape clears the text and the second one gives the keyboard back to the game.
	expect(type("Escape", "Escape", "Escape")).toEqual([true, true, false]);
	expect(state.folded).toEqual(["camera"]);
});

test("the controls change the settings and the section counts them", () => {
	const { value, click, type, texts, rect } = open();
	expect(texts().filter(text => text === "✓")).toHaveLength(1);
	click("paused control");
	expect([value("paused"), texts().filter(text => text === "✓").length]).toEqual([true, 2]);
	expect(texts()).toContain("1 changed");
	click("gravity control", 0.99);
	expect(value("gravity")).toBe(20);
	expect(texts()).toContain("2 changed");
	click("paused control");
	expect([value("paused"), texts().includes("1 changed")]).toEqual([false, true]);

	// A number above the range of the slider extends it.
	click("speed number");
	type("3", "0", "Enter");
	expect(value("speed")).toBe(30);
	click("speed control", 0.5);
	expect(value("speed")).toBe(15);

	click("solver control");
	const { x, y, height } = rect("solver control")!;
	expect(rect("XPBD")).toMatchObject({ x: x + 5, y: y + height + 4 + 5 + 3 * 28 });
	click("XPBD");
	expect([value("solver"), rect("XPBD")]).toEqual(["XPBD", undefined]);
});

test("a hint explains a setting while the pointer rests on its row", () => {
	const { ui, rect, texts } = open();
	const { x, y } = rect("wind")!;
	expect(ui.pointer("move", { x: x + 20, y: y + 10 })).toBe(true);
	ui.tick(0);
	ui.tick(500);
	ui.frame({ width: 640, height: 720 });
	expect(texts()).toContain("world.wind");
	const hint = ui.boxes.at(-1)!.rect;
	expect(hint.y).toBeGreaterThan(y + rect("wind")!.height);
});
