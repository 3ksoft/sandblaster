import { defineConfig, type Plugin } from "vite";
import { compileExamples, sources } from "./examples/styles.js";

// examples/styles.ts reads the TSX files, so it runs here and the browser gets its result.
const styles: Plugin = {
	name: "gui-styles",
	load(id) {
		if (id !== import.meta.dirname + "/examples/styles.ts") return;
		for (const file of sources) this.addWatchFile(file);
		return `export const styles = ${JSON.stringify(compileExamples())}`;
	},
};

// Fonts come from ../vector and the examples share its text engine.
export default defineConfig({
	root: import.meta.dirname + "/examples",
	plugins: [styles],
	server: { fs: { allow: ["../../..", "../../../../schema-pop"] } },
	build: { target: "esnext" },
});
