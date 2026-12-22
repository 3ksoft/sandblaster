import { createRenderer, type Shape } from "./renderer";
import type { FontInfo } from "./font";
import type { SvgInfo } from "./svg";
import { batchSize, batches, grid, height, iconCases, page, summarize, textCases, width } from "./workloads";

interface Result extends ReturnType<typeof summarize> {
	name: string;
	count: number;
	size: number;
	instances: number;
	dpr: number;
	samplesNs: number[];
}

export async function benchmark(face: { name: string; dir: string }) {
	const main = document.querySelector("main")!;
	main.className = "bench";
	main.innerHTML = `
		<div class="intro"><h1>GPU benchmark</h1><div><button id="save" disabled>Save JSON</button>
		<button id="run" disabled>Run again</button></div></div>
		<p>1280 × 720 logical pixels · 10 warmups · 60 measured draws · clear excluded</p>
		<article><table>
			<thead><tr><th>Scene</th><th>Size</th><th>Instances</th><th>DPR</th><th>Median</th><th>P95</th><th>Mean</th><th>Below resolution</th></tr></thead>
			<tbody></tbody>
		</table></article>
		<p id="progress" role="status"></p>`;
	const status = document.getElementById("status")!;
	const progress = document.getElementById("progress")!;
	const save = main.querySelector<HTMLButtonElement>("#save")!;
	const run = main.querySelector<HTMLButtonElement>("#run")!;
	const table = main.querySelector("tbody")!;
	const results: Result[] = [];
	const report = { font:face.name, adapter: "", width, height, warmups: batchSize, samples: batchSize*batches, results };
	const us = (v: number) => v > 0 ? v.toFixed(1) + " µs" : "Unresolved";

	async function suite(kind: "font" | "svg") {
		const prefix = kind === "font" ? face.dir+"font" : "/generated/svg";
		const info: FontInfo | SvgInfo = await fetch(prefix+".json").then(r => r.json());
		const binary = await fetch(prefix+".bin").then(r => r.arrayBuffer());
		const gpu = await createRenderer(document.createElement("canvas"),info,binary,batchSize);
		async function measure(name: string, count: number, size: number, shapes: Shape[]) {
			gpu.setShapes(shapes);
			for (const dpr of [1,2]) {
				progress.textContent = `Measuring ${count} × ${name} at ${size} px, DPR ${dpr}`;
				const samplesNs = await gpu.measure(width*dpr,height*dpr,size*dpr,batches);
				const result = { name, count, size, instances: shapes.length, dpr, samplesNs, ...summarize(samplesNs) };
				results.push(result);
				const row = table.insertRow();
				if (count === 3000 && size === 12) row.className = "baseline";
				for (const value of [count.toLocaleString("en-US")+" × "+name, size+" px", shapes.length, dpr,
					us(result.medianUs), us(result.p95Us), us(result.meanUs), result.zeroSamples+"/"+samplesNs.length]) row.insertCell().textContent = String(value);
			}
		}
		try {
			if (!gpu.timed) throw new Error("This adapter does not support timestamp-query.");
			report.adapter = gpu.adapter;
			status.textContent = gpu.adapter || "WebGPU active";
			status.className = "ready";
			if ("glyphs" in info) {
				for (const [count,size] of textCases) await measure("glyph",count,size,page(info,count,size));
			} else {
				for (const [name,count] of iconCases) await measure(name,count,32,grid(info,name,count,32));
			}
		} finally {
			gpu.destroy();
		}
	}
	async function start() {
		run.disabled = save.disabled = true;
		table.replaceChildren();
		results.length = 0;
		status.textContent = "Starting WebGPU…";
		progress.textContent = "Preparing geometry…";
		Object.assign(window, { benchResult: undefined, benchError: undefined });
		try {
			await suite("font");
			await suite("svg");
			const zeros = results.reduce((sum,r) => sum+r.zeroSamples,0);
			progress.textContent = zeros
				? `${zeros} samples below timer resolution. Zeros retained in statistics.`
				: "Complete. Each sample measures one instanced pass, including attachment load and store.";
			Object.assign(window, { benchResult: report });
			save.disabled = false;
		} catch (error) {
			status.textContent = "Benchmark stopped";
			status.className = "";
			progress.textContent = String(error);
			Object.assign(window, { benchError: String(error) });
		} finally {
			run.disabled = false;
		}
	}
	run.onclick = start;
	save.onclick = () => {
		const link = document.createElement("a");
		link.href = URL.createObjectURL(new Blob([JSON.stringify(report,null,2)], { type:"application/json" }));
		link.download = "vector-benchmark.json";
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href),1000);
	};
	await start();
}
