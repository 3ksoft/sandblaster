import type { StyleDeclaration, ThemeColor } from "../schema/style.js";
import { border, fontSize, opacity, radius, ring, spacing } from "./scales.js";

const utilities = new Map<string, StyleDeclaration>([
	["flex", { display: "flex" }], ["hidden", { display: "none" }],
	["flex-row", { direction: "row" }], ["flex-col", { direction: "column" }],
	["grow", { grow: 1 }], ["grow-0", { grow: 0 }],
	["shrink", { shrink: 1 }], ["shrink-0", { shrink: 0 }],
	["relative", { position: "relative" }], ["absolute", { position: "absolute" }],
	["w-full", { width: "full" }], ["h-full", { height: "full" }],
	["w-fit", { width: "content" }], ["h-fit", { height: "content" }],
	["font-bold", { bold: true }], ["font-normal", { bold: false }],
	["italic", { italic: true }], ["not-italic", { italic: false }],
	["whitespace-nowrap", { nowrap: true }], ["whitespace-normal", { nowrap: false }],
]);
for (const align of ["start", "end", "center", "stretch"] as const)
	utilities.set("items-" + align, { align });
for (const justify of ["start", "center", "end", "between"] as const)
	utilities.set("justify-" + justify, { justify });
for (const textAlign of ["left", "center", "right"] as const)
	utilities.set("text-" + textAlign, { textAlign });
for (const overflow of ["visible", "hidden", "scroll"] as const)
	utilities.set("overflow-" + overflow, { overflow });

for (const [key, value] of Object.entries(spacing)) {
	utilities.set("gap-" + key, { gap: value });
	utilities.set("size-" + key, { width: value, height: value });
	for (const [prefix, field] of [
		["w", "width"], ["h", "height"], ["min-w", "minWidth"], ["max-w", "maxWidth"],
		["min-h", "minHeight"], ["max-h", "maxHeight"],
	] as const) utilities.set(prefix + "-" + key, { [field]: value });
	for (const edge of ["top", "right", "bottom", "left"] as const) {
		utilities.set(edge + "-" + key, { [edge]: value });
		utilities.set("-" + edge + "-" + key, { [edge]: -value });
	}
	utilities.set("inset-" + key, { top: value, right: value, bottom: value, left: value });
}
for (const [key, value] of Object.entries(radius))
	utilities.set(key === "DEFAULT" ? "rounded" : "rounded-" + key, { radii: [value, value, value, value] });
for (const [key, value] of Object.entries(border))
	utilities.set(key === "DEFAULT" ? "border" : "border-" + key, { borderWidth: value });
for (const [key, value] of Object.entries(ring))
	utilities.set(key === "DEFAULT" ? "ring" : "ring-" + key, { ringWidth: value });
for (const [key, value] of Object.entries(fontSize)) utilities.set("text-" + key, { fontSize: value });
for (const [key, value] of Object.entries(opacity)) utilities.set("opacity-" + key, { opacity: value });

const paddingSides = new Map([
	["p", [0, 1, 2, 3]], ["px", [1, 3]], ["py", [0, 2]],
	["pt", [0]], ["pr", [1]], ["pb", [2]], ["pl", [3]],
]);

export function applyUtility(target: StyleDeclaration, name: string, color: (key: string) => ThemeColor) {
	const patch = utilities.get(name);
	if (patch) {
		Object.assign(target, patch);
		return;
	}
	const dash = name.indexOf("-");
	const prefix = name.slice(0, dash);
	const key = name.slice(dash + 1);
	const sides = paddingSides.get(prefix);
	if (sides && Object.hasOwn(spacing, key)) {
		const padding = target.padding ??= [null, null, null, null];
		for (const side of sides) padding[side] = spacing[key]!;
		return;
	}
	if (prefix === "bg") target.background = color(key);
	else if (prefix === "text") target.textColor = color(key);
	else if (prefix === "border") target.borderColor = color(key);
	else if (prefix === "ring") target.ringColor = color(key);
	else throw new Error("Unsupported utility");
}
