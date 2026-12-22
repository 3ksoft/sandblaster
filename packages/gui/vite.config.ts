import { defineConfig } from "vite";

// Fonts come from ../vector and the examples share its text engine.
export default defineConfig({
	root: import.meta.dirname + "/examples",
	server: { fs: { allow: ["../../..", "../../../../schema-pop"] } },
	build: { target: "esnext" },
});
