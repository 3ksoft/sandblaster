/**
 * Runs test/gpu/*.suite.ts on a real GPU: Bun bundles, Node executes on Dawn (npm `webgpu`).
 * Not Bun: Dawn's binding crashes the process under Bun's N-API (docs/headless.md).
 *
 *   bun run test:gpu                 everything
 *   bun run test:gpu "vec3"          only tests whose name matches the pattern
 */
import path from "node:path";
import { gpuEnv } from "./gpuEnv";

const root = path.resolve(import.meta.dir, "..");
const suites = [...new Bun.Glob("test/gpu/*.suite.ts").scanSync({ cwd: root, absolute: true })].sort();
const built = await Bun.build({
	entrypoints: suites,
	outdir: path.join(root, "node_modules/.cache/sandblaster-gpu"),
	target: "node",
	format: "esm",
	external: ["webgpu"],
});
if (!built.success) {
	for (const log of built.logs) console.error(log);
	process.exit(1);
}
const pattern = process.argv[2];
let failed = false;
for (const { kind, path: file } of built.outputs) {
	if (kind !== "entry-point") continue;
	// Plain `node suite.js`, not `node --test`: with forced exit the runner's child process quits
	// before its parent has read all of its output, and the last tests silently go missing.
	const child = Bun.spawn([
		process.env.NODE_BIN ?? "node",
		// Dawn keeps the event loop alive after the last test.
		"--test-force-exit",
		...(pattern ? [`--test-name-pattern=${pattern}`] : []),
		file,
	], { env: gpuEnv(), stdout: "inherit", stderr: "inherit" });
	if (await child.exited !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
