import { defineConfig } from "vite";

export default defineConfig({
	root: import.meta.dirname + "/examples",
	server: { fs: { allow: [".."] } },
	build: { target: "esnext" },
});
