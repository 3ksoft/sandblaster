import { batchSize, batches, iconCases, textCases } from "../src/workloads";

const out = "build/benchmark";
const process = Bun.spawn([
	"bun", "../../tools/frames.ts", "http://localhost:5287/?bench",
	"--start", "bunx vite preview --port 5287 --strictPort",
	"--size", "1360x1080", "--out", out,
	"--wait", "!!(window.benchResult || window.benchError)",
	"--eval", "window.benchResult || window.benchError",
], { stdout: "pipe", stderr: "inherit" });
const log = await new Response(process.stdout).text();
if (await process.exited) throw new Error("Benchmark capture failed\n" + log);
const report = await Bun.file(out + "/result.json").json();
if (typeof report === "string") throw new Error(report);
if (report.results.length !== 2*(textCases.length + iconCases.length))
	throw new Error("Incomplete workload matrix");
for (const row of report.results) {
	if (row.samplesNs.length !== batchSize*batches || row.samplesNs.every((ns: number) => ns === 0))
		throw new Error("Incomplete timestamps or timer resolution too coarse for " + row.name);
}
console.log(report.adapter, "· GPU time in µs");
console.table(report.results.map(({ samplesNs, ...row }: { samplesNs: number[] }) => row));
console.log(out + "/result.json", out + "/frame-0000.png");
