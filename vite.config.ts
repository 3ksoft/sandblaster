import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
	server: {
		host: true,
	},
	build: {
		target: "esnext",
		sourcemap: true,
		// Kept out of dist/, which belongs to the package build.
		outDir: "dist-example",
		rollupOptions: {
			input: {
				index: resolve(import.meta.dirname, "index.html"),
				gradient: resolve(import.meta.dirname, "example/gradient.html"),
				particles: resolve(import.meta.dirname, "example/particles.html"),
			},
		},
	},
});
