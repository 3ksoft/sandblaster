import { scope } from "@schema-pop/schema";

// The model imports only types from here, so games do not get ArkType in their bundles.
export const $tuning = scope({
	// An array is one setting, edited number by number.
	Value: "number | boolean | string | number[]",
	// Minimum, maximum and step of a slider.
	Range: ["number", "number", "number"],

	// One value that a game can tune. The path leads to it in the object of the game.
	Setting: {
		"+": "reject",
		path: "string",
		section: "string",
		label: "string",
		comment: "string",
		initial: "Value",
		"kind?": "string",
		"options?": "string[]",
	},

	// What the browser remembers between visits. An override counts only for the initial value that
	// it was made against, so a new value in the code wins.
	Override: { "+": "reject", value: "Value", base: "Value" },
	Overrides: "Record<string, Override>",
	PanelState: { "+": "reject", open: "boolean", sections: "string[]" },
});

export const { Value, Range, Setting, Override, Overrides, PanelState } = $tuning.export();

export type Value = typeof Value.infer;
export type Range = typeof Range.infer;
export type Setting = typeof Setting.infer;
export type Override = typeof Override.infer;
export type Overrides = typeof Overrides.infer;
export type PanelState = typeof PanelState.infer;
