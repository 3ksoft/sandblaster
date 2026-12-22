import { readFileSync } from "node:fs";
import { collectClasses } from "../src/compiler/collect.js";
import { compileSheet, defaultTheme } from "../src/compiler/index.js";

export const sources = ["controls.tsx", "panel.tsx", "tuning.tsx", "list.tsx"].map(name => import.meta.dirname + "/" + name);

const themes = [
	{ ...defaultTheme, secondary: "zinc-400", track: "zinc-800" },
	{ surface: "white", primary: "zinc-950", muted: "zinc-300", accent: "indigo-600", secondary: "zinc-600", track: "zinc-200" },
];

export function compileExamples() {
	return compileSheet(sources.flatMap(file => collectClasses(readFileSync(file, "utf8"), file)), themes);
}
export const styles = compileExamples();
