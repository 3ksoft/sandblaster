import { restoreTuning } from "../src/tuning/index.js";

export const TUNING = {
	/** Pull towards the ground, in m/s². */
	gravity: 9.8,

	/** The level and the physics engine. */
	world: {
		/** The same seed makes the same level. */
		seed: 230,
		/** Left, bottom, right and top edge. */
		bounds: [-50, -30, 50, 30] as [number, number, number, number],
		/** Steps of the physics engine per frame. */
		substeps: 3,
		wind: -1.5,
	},

	player: {
		controller: "wheel" as "wheel" | "foot",
		/** Top speed on flat ground, in m/s. */
		speed: 6,
		/** Allows one more jump in the air. */
		doubleJump: true,
	},
};

export const TUNING_INITIAL = restoreTuning("example", TUNING);
