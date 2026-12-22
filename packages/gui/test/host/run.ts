// Checks src/host/browser.ts with real input in Chromium, in both policies: bun run host
import { readFileSync } from "node:fs";
import { createServer } from "vite";

const root = import.meta.dirname + "/../..";
const read = (name: string) => readFileSync(`${import.meta.dirname}/${name}.js`, "utf8");
// Silent, because the page fails once until frames.ts has warmed up the GPU. It logs real errors.
const server = await createServer({ configFile: root + "/vite.config.ts", server: { host: "127.0.0.1", port: 0 }, logLevel: "silent" });
await server.listen();
try {
	const url = server.resolvedUrls!.local[0]!;
	const codes = await Promise.all([["overlay", "&input=overlay"], ["modal", ""]].map(async ([name, query]) => {
		const script = `(async () => {\n${read("input")}\n${read(name!)}\nreturn "${name}: " + passed.length + " checks passed";\n})()`;
		const child = Bun.spawn(["bun", root + "/../../tools/frames.ts", `${url}?scene=tuning${query}`,
			"--out", `${root}/dist/host-${name}`, "--size", "640x760", "--timeout", "30", "--wait", "!!window.gui", "--eval", script,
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
