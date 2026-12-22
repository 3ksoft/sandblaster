/// <reference types="vite/client" />
// A stand-in for a game. It writes on the page what the panel makes it do.
import { showTuning } from "../src/tuning/dom.js";
import { Tuning } from "../src/tuning/index.js";
import { TUNING, TUNING_INITIAL } from "./values.js";
import source from "./values.ts?raw";

const calls: string[] = [];
const call = (name: string) => () => { calls.push(name); };

const tuning = new Tuning({
	name: "example", values: TUNING, initial: TUNING_INITIAL, source,
	kinds: {
		respawn: { badge: "↻", hint: "Respawns the player", delay: 350, run: call("respawn") },
		engine: { delay: 80, run: call("engine") },
		restart: { badge: "R", hint: "Applies after a world restart" },
	},
	apply: { "player.controller": "respawn", "world.substeps": "engine", "world.seed": "restart", "world.bounds": "restart" },
	ranges: { "world.seed": [0, 999, 1], "world.substeps": [1, 8, 1] },
	options: { "player.controller": ["wheel", "foot"] },
	actions: [
		{ label: "Respawn", hint: "A new body for the player", run: call("respawn") },
		{ label: "Restart world", hint: "Builds the level again", kind: "restart", run() {
			calls.push("restart");
			tuning.applied("restart");
		} },
	],
	state: { open: true, sections: ["general", "world"] },
});
const remove = showTuning(tuning);

const page = document.querySelector("pre")!;
setInterval(() => { page.textContent = JSON.stringify(TUNING, null, 2) + "\n" + calls.join(" "); }, 100);
Object.assign(window, { kit: { TUNING, calls, tuning, remove } });
