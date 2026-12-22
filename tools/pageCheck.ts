// Checks the pages of a package with real input in Chromium. Each check is a list of scripts that
// run one after another in one async function, after the helpers from pageInput.js.
import { readFileSync } from "node:fs";
import { createServer } from "vite";

export interface PageCheck {
	/** Path and query on the vite server of the package. */
	page: string;
	/** An expression that is true when the page is ready. */
	ready: string;
	scripts: readonly string[];
	/** Width and height of the window. */
	size?: string;
}

/** Runs the checks at the same time and sets the exit code. */
export async function checkPages(root: string, checks: Readonly<Record<string, PageCheck>>) {
	// Silent, because a page with WebGPU fails once until frames.ts has warmed up the GPU. It logs real errors.
	const server = await createServer({ configFile: root + "/vite.config.ts", server: { host: "127.0.0.1", port: 0 }, logLevel: "silent" });
	await server.listen();
	try {
		const codes = await Promise.all(Object.entries(checks).map(async ([name, { page, ready, scripts, size = "640x760" }]) => {
			const source = [import.meta.dirname + "/pageInput.js", ...scripts].map(file => readFileSync(file, "utf8")).join("\n");
			const child = Bun.spawn(["bun", import.meta.dirname + "/frames.ts", server.resolvedUrls!.local[0]! + page,
				"--out", `${root}/dist/check-${name}`, "--size", size, "--timeout", "30", "--wait", ready,
				"--eval", `(async () => {\n${source}\nreturn "${name}: " + passed.length + " checks passed";\n})()`,
			], { stdout: "pipe", stderr: "pipe" });
			const [out, log] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
			const code = await child.exited;
			console.log(code ? name + " failed\n" + log : out.split("\n")[0]);
			return code;
		}));
		process.exitCode = Math.max(...codes);
	} finally {
		await server.close();
	}
}
