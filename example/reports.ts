/**
 * Build the artifact report for every example.
 *
 * Linking is pure, so this runs headless — no browser, no GPU — over the exact
 * same definitions the demos execute. The reports land in public/, which vite
 * serves as-is and copies into a build, so the landing page can link to them.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { artifactReport } from "../src/report";
import { createGradientEngine } from "./gradient.engine";
import { createParticlesEngine } from "./particles.engine";

// Canvas format is a runtime detail of the page; linking only needs a valid
// one, and every render target in these examples uses the same.
const FORMAT: GPUTextureFormat = "bgra8unorm";

const examples = [
	{
		slug: "gradient",
		title: "Gradient",
		create: () => createGradientEngine(FORMAT).engine,
	},
	{
		slug: "particles",
		title: "Particles",
		create: () => createParticlesEngine(FORMAT).engine,
	},
];

const outDir = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "reports");
mkdirSync(outDir, { recursive: true });

for (const example of examples) {
	const engine = example.create();
	const artifact = engine.serialize(engine.link());
	const html = artifactReport(artifact, {
		title: `Sandblaster · ${example.title}`,
		generatedAt: new Date().toISOString(),
	});

	const htmlPath = join(outDir, `${example.slug}.html`);
	const jsonPath = join(outDir, `${example.slug}.artifact.json`);
	writeFileSync(htmlPath, html);
	writeFileSync(jsonPath, JSON.stringify(JSON.parse(artifact), null, 2));
	console.error(
		`${example.slug}: ${(html.length / 1024).toFixed(1)} KiB report · ${(artifact.length / 1024).toFixed(1)} KiB artifact`,
	);
}
