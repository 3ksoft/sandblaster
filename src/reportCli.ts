/**
 * CLI wrapper around artifactReport(). Reads a serialized artifact and writes
 * the HTML page next to it, or to an explicit path.
 *
 *   bun run report pipeline.artifact.json [report.html]
 */

import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { artifactReport } from "./report";

const [input, output] = process.argv.slice(2);

if (!input || input === "--help" || input === "-h") {
	console.error("usage: sandblaster-report <artifact.json> [out.html]");
	process.exit(input ? 0 : 1);
}

const target = output ?? input.replace(/\.json$/i, "") + ".report.html";
const html = artifactReport(readFileSync(input, "utf8"), {
	title: `Sandblaster · ${basename(input)}`,
	generatedAt: new Date().toISOString(),
});
writeFileSync(target, html);
console.error(`${target} · ${(html.length / 1024).toFixed(1)} KiB`);
