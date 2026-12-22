import { expect, jest, test } from "bun:test";
import { readComments } from "../src/tuning/comments.js";
import { restoreTuning, Tuning, type TuningOptions, type TuningStorage } from "../src/tuning/index.js";
import { defaultRange, parseNumber, snap, widen } from "../src/tuning/numbers.js";

const code = () => ({
	gravity: 10,
	world: { seed: 230, bounds: [-51, -51, 51, 51] as [number, number, number, number], steps: 3 },
	player: { speed: 6, controller: "wheel" as "wheel" | "foot", doubleJump: true, wheel: { radius: 0.5 } },
});
type Code = ReturnType<typeof code>;

function memory(data: Record<string, unknown> = {}) {
	const items = new Map(Object.entries(data).map(([key, value]) => [key, JSON.stringify(value)]));
	const storage: TuningStorage = {
		getItem: key => items.get(key) ?? null,
		setItem: (key, value) => { items.set(key, value); },
		removeItem: key => { items.delete(key); },
	};
	return { storage, saved: (key: string) => JSON.parse(items.get(key) ?? "null") as unknown };
}

function open<Kind extends string = never>(options: Partial<TuningOptions<Code, Kind>> = {}, data = {}) {
	const { storage, saved } = memory(data);
	const values = code();
	const initial = restoreTuning("game", values, storage);
	const tuning = new Tuning({ name: "game", values, initial, storage, ...options } as TuningOptions<Code, Kind>);
	const setting = (path: string) => tuning.settings.find(setting => setting.path === path)!;
	const section = (name: string) => tuning.sections.find(section => section.name === name)!;
	return { values, initial, tuning, setting, section, saved };
}

function withTime(run: (pass: (time: number) => void) => void) {
	jest.useFakeTimers();
	try {
		run(time => { jest.advanceTimersByTime(time); });
	} finally {
		jest.useRealTimers();
	}
}

test("lists each value of the object once, with the ones outside of sections first", () => {
	const { tuning } = open();
	expect(tuning.sections.map(({ name, settings }) => [name, settings.map(({ label }) => label)])).toEqual([
		["general", ["gravity"]],
		["world", ["seed", "bounds", "steps"]],
		["player", ["speed", "controller", "doubleJump", "wheel.radius"]],
	]);
});

test("skips what is not a value", () => {
	const values = { none: null, empty: [], names: ["a"], run() {}, deep: { items: [{ size: 1 }], size: 2 } };
	const tuning = new Tuning({ name: "odd", values, initial: structuredClone({ ...values, run: undefined }) as never, storage: null });
	expect(tuning.settings.map(({ path }) => path)).toEqual(["deep.size"]);
});

test("writes into the object of the game and leaves the code values alone", () => {
	const { values, initial, tuning, setting } = open();
	const { bounds } = values.world;
	tuning.set(setting("player.speed"), 7);
	tuning.setItem(setting("world.bounds"), 1, -30);
	expect(values.player.speed).toBe(7);
	expect(values.world.bounds).toEqual([-51, -30, 51, 51]);
	// The world that runs now may still use the old array.
	expect(bounds).toEqual([-51, -51, 51, 51]);
	expect(initial).toEqual(code());
	expect(tuning.changed.map(({ path }) => path)).toEqual(["world.bounds", "player.speed"]);

	tuning.reset([setting("world.bounds")]);
	expect(tuning.changed.map(({ path }) => path)).toEqual(["player.speed"]);
	tuning.reset();
	expect(values).toEqual(code());
	values.world.bounds[0] = 0;
	expect(initial.world.bounds[0]).toBe(-51);
});

test("saves changes once they stop, and restores them before the game starts", () => withTime(pass => {
	const { tuning, setting, saved } = open();
	tuning.set(setting("player.speed"), 7);
	pass(200);
	tuning.set(setting("player.speed"), 8);
	pass(200);
	expect(saved("game.tuning")).toBeNull();
	pass(100);
	const overrides = saved("game.tuning");
	expect(overrides).toEqual({ "player.speed": { value: 8, base: 6 } });

	const again = open({}, { "game.tuning": overrides });
	expect(again.values.player.speed).toBe(8);
	expect(again.initial.player.speed).toBe(6);
	again.tuning.reset();
	pass(250);
	expect(again.saved("game.tuning")).toBeNull();
}));

test("drops overrides that no longer fit the code", () => {
	const { values, saved } = open({}, { "game.tuning": {
		"player.speed": { value: 9, base: 5 },
		"player.gone": { value: 1, base: 2 },
		"player.controller": { value: 3, base: "wheel" },
		"world.bounds": { value: [1, 2], base: [-51, -51, 51, 51] },
		"world": { value: 1, base: 2 },
		"gravity": null,
		"world.seed": { value: 7, base: 230 },
	} });
	expect(values).toEqual({ ...code(), world: { ...code().world, seed: 7 } });
	expect(saved("game.tuning")).toEqual({ "world.seed": { value: 7, base: 230 } });
});

test("works without storage, and with broken data in it", () => {
	const values = code();
	expect(restoreTuning("game", values, null)).toEqual(values);
	const broken: TuningStorage = { getItem: () => "{", setItem() { throw new Error("full"); }, removeItem() {} };
	expect(restoreTuning("game", values, broken)).toEqual(values);
	const tuning = new Tuning({ name: "game", values, initial: code(), storage: broken });
	tuning.isOpen = true;
	expect(tuning.isOpen).toBe(true);
});

test("applies each kind once after its last change", () => withTime(pass => {
	const calls: string[] = [];
	const { tuning, setting } = open({
		kinds: { respawn: { delay: 350, run: () => calls.push("respawn") }, engine: { delay: 80, run: () => calls.push("engine") } },
		apply: { "player.speed": "respawn", "world.steps": "engine", "world.seed": "engine" },
	});
	for (const speed of [7, 8, 9]) {
		tuning.set(setting("player.speed"), speed);
		pass(100);
	}
	tuning.set(setting("player.speed"), 9);
	tuning.set(setting("gravity"), 1);
	expect(calls).toEqual([]);
	pass(300);
	expect(calls).toEqual(["respawn"]);
	tuning.set(setting("world.steps"), 4);
	tuning.set(setting("world.seed"), 4);
	tuning.reset();
	pass(1000);
	expect(calls).toEqual(["respawn", "engine", "respawn"]);
}));

test("changes without a way to apply them wait for the game", () => {
	const options = { kinds: { restart: { badge: "R" } }, apply: { "world.seed": "restart", "world.bounds": "restart" } } as const;
	const { values, tuning, setting } = open(options, { "game.tuning": { "world.seed": { value: 7, base: 230 } } });
	expect(tuning.isWaiting("restart")).toBe(false);
	tuning.set(setting("world.seed"), 8);
	expect(tuning.isWaiting("restart")).toBe(true);
	tuning.set(setting("world.seed"), 7);
	expect(tuning.isWaiting("restart")).toBe(false);
	values.world.bounds[2] = 40;
	expect(tuning.isWaiting("restart")).toBe(true);
	tuning.applied("restart");
	expect(tuning.isWaiting("restart")).toBe(false);
});

test("notices changes made elsewhere, saves them and does not apply them", () => withTime(pass => {
	let applied = 0, shown = 0;
	const { values, tuning, setting, saved } = open({ kinds: { engine: { run: () => { applied++; } } }, apply: { "world.steps": "engine" } });
	const stop = tuning.subscribe(() => { shown++; });
	tuning.refresh();
	expect(shown).toBe(0);
	values.world.steps = 40;
	values.world.bounds[0] = -1;
	tuning.refresh();
	tuning.refresh();
	expect(shown).toBe(1);
	expect(tuning.range(setting("world.steps"))[1]).toBe(60);
	pass(1000);
	expect(applied).toBe(0);
	expect(Object.keys(saved("game.tuning") as object)).toEqual(["world.bounds", "world.steps"]);
	stop();
	tuning.set(setting("world.steps"), 3);
	expect(shown).toBe(1);
}));

test("a search opens what it finds and leaves the remembered sections alone", () => {
	const { tuning, section, saved } = open({ state: { sections: ["world"] } });
	const opened = () => tuning.sections.filter(section => tuning.isSectionOpen(section)).map(({ name }) => name);
	expect(opened()).toEqual(["world"]);
	tuning.filter = " SPEED ";
	expect(tuning.settings.filter(setting => tuning.isFound(setting)).map(({ path }) => path)).toEqual(["player.speed"]);
	expect(opened()).toEqual(["player"]);
	tuning.toggleSection(section("player"));
	expect(opened()).toEqual([]);
	tuning.filter = "s";
	expect(opened()).toEqual(["world", "player"]);
	tuning.filter = "";
	expect(opened()).toEqual(["world"]);
	expect(saved("game.tuningUi")).toBeNull();

	tuning.toggleSection(section("player"));
	tuning.toggleSection(section("world"));
	expect(opened()).toEqual(["player"]);
	expect(saved("game.tuningUi")).toEqual({ open: false, sections: ["player"] });
});

test("what someone opened wins over what the game opens first", () => {
	const state = { open: true, sections: ["world"] };
	expect(open({ state }).tuning.isOpen).toBe(true);
	const { tuning, section } = open({ state }, { "game.tuningUi": { open: false, sections: ["player"] } });
	expect(tuning.isOpen).toBe(false);
	expect(tuning.isSectionOpen(section("world"))).toBe(false);
	expect(tuning.isSectionOpen(section("player"))).toBe(true);
});

test("copies changes with all digits", () => {
	const { tuning, setting } = open();
	tuning.set(setting("world.seed"), 1234567);
	tuning.set(setting("player.controller"), "foot");
	tuning.setItem(setting("world.bounds"), 0, -40);
	expect(tuning.text.split("\n").slice(1)).toEqual([
		"world.seed: 1234567 // 230",
		"world.bounds: [-40, -51, 51, 51] // [-51, -51, 51, 51]",
		'player.controller: "foot" // "wheel"',
	]);
});

test("sliders have the given range or one from the value, and grow with typed values", () => {
	const { tuning, setting } = open({ ranges: { "world.seed": [0, 999, 1] } });
	const range = (path: string) => tuning.range(setting(path));
	expect(range("world.seed")).toEqual([0, 999, 1]);
	expect(range("player.speed")).toEqual([0, 20, 0.05]);
	tuning.slide(setting("player.speed"), 7.12);
	expect(tuning.value(setting("player.speed"))).toBe(7.1);
	tuning.slide(setting("player.speed"), 99);
	expect(tuning.value(setting("player.speed"))).toBe(20);
	tuning.set(setting("player.speed"), 100);
	expect(range("player.speed")).toEqual([0, 150, 0.05]);
	tuning.set(setting("player.speed"), 1);
	expect(range("player.speed")).toEqual([0, 150, 0.05]);
});

test("ranges and numbers", () => {
	expect(defaultRange(0)).toEqual([0, 1, 0.01]);
	expect(defaultRange(-0.3)).toEqual([-1, 0, 0.002]);
	expect(widen([0, 1, 0.1], -2)).toEqual([-3, 1, 0.1]);
	expect(widen([-2, -1, 0.1], 0)).toEqual([-2, 0, 0.1]);
	expect(widen([1, 8, 1], 0)).toEqual([0, 8, 1]);
	expect(snap([0.025, 0.25, 0.01], 0.031)).toBe(0.035);
	expect(snap([0, 1, 0.1], 0.30000000000000004)).toBe(0.3);
	expect(snap([0, 1, 0.3], 1)).toBe(0.9);
	expect(["1,5", " -2 ", "1e3", "", " ", "x", "1/0", "Infinity"].map(parseNumber)).toEqual([1.5, -2, 1000, null, null, null, null, null]);
});

test("a list of settings has its own labels and sections", () => {
	const { tuning } = open({
		settings: [
			{ path: "player.speed", section: "Movement", label: "Walk speed (m/s)", range: [1, 25, 0.5] },
			{ path: "gravity", section: "Movement", label: "Gravity", kind: "engine" },
		],
		kinds: { engine: {} },
		ranges: { gravity: [0, 60, 1] },
	});
	expect(tuning.sections.map(({ name }) => name)).toEqual(["Movement"]);
	expect(tuning.settings.map(setting => tuning.range(setting))).toEqual([[1, 25, 0.5], [0, 60, 1]]);
	tuning.filter = "walk";
	expect(tuning.settings.map(setting => tuning.isFound(setting))).toEqual([true, false]);
	expect(() => open({ settings: [{ path: "player.gone" as "gravity", section: "", label: "" }] })).toThrow("player.gone");
});

test.each(["  ", "\t"])("reads comments above keys, indented with %j", indent => {
	const source = `
/** Not a value. */
const other = 1;
export const TUNING = {
	// Pull towards
	// the ground.
	gravity: 10,

	/** The level. */
	world: {
		/** Same seed,
		 * same world. */
		seed: 230,
		steps: 3, // not above
		/* Edges. */
		bounds: [
			-51, 51,
		],
		// Cut off by an empty line.

		size: 1,
	},
	player: {
		wheel: {
			// In tiles.
			radius: 0.5,
		},
		// Top speed.
		"speed": 6,
	},
};`.replaceAll("\t", indent);
	expect(Object.fromEntries(readComments(source))).toEqual({
		gravity: "Pull towards the ground.",
		world: "The level.",
		"world.seed": "Same seed, same world.",
		"world.bounds": "Edges.",
		"player.wheel.radius": "In tiles.",
		"player.speed": "Top speed.",
	});
});

test("comments become hints", () => {
	const { setting, section } = open({ source: "{\n  // Level.\n  world: {\n    // Same world.\n    seed: 1,\n  },\n}" });
	expect(section("world").comment).toBe("Level.");
	expect(setting("world.seed").comment).toBe("Same world.");
	expect(setting("world.steps").comment).toBe("");
});

test("tables accept only paths and kinds that exist", () => {
	const common = { name: "game", values: code(), initial: code(), storage: null };
	new Tuning({ ...common, kinds: { engine: {} }, apply: { "player.wheel.radius": "engine", gravity: "engine" },
		ranges: { "player.speed": [0, 9, 1] }, options: { "player.controller": ["wheel", "foot"] } });
	// @ts-expect-error a misspelled kind
	new Tuning({ ...common, kinds: { engine: {} }, apply: { gravity: "engin" } });
	// @ts-expect-error a kind that is not described
	new Tuning({ ...common, apply: { gravity: "engine" } });
	// @ts-expect-error a value that is gone
	new Tuning({ ...common, ranges: { "player.jump": [0, 9, 1] } });
	// @ts-expect-error a section is not a value
	new Tuning({ ...common, kinds: { engine: {} }, apply: { player: "engine" } });
	// @ts-expect-error a slider for a text
	new Tuning({ ...common, ranges: { "player.controller": [0, 9, 1] } });
	// @ts-expect-error options for a number
	new Tuning({ ...common, options: { "player.speed": ["1"] } });
	// @ts-expect-error a button for a kind that is not described
	new Tuning({ ...common, kinds: { engine: {} }, actions: [{ label: "", hint: "", run() {}, kind: "restart" }] });
});
