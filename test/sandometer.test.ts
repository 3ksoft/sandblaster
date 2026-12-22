import { describe, expect, test } from "bun:test";
import { scope } from "@schema-pop/schema";
import { wgsl } from "@schema-pop/schema";
import { Sandblaster } from "../src";
import { createFakeDevice, type FakeDeviceOptions } from "./fakeDevice";

async function engineOn(device: GPUDevice) {
	const $ = scope({ ...wgsl.import(), Value: { n: "u32" } });
	const engine = Sandblaster.create($);
	const value = engine.buffer(engine.type("Value"), { count: 2 });
	engine.compute({
		label: "bump",
		resources: { value },
		compute: { workgroupSize: [1, 1, 1], code: "value[0].n = value[0].n + 1u;" },
	});
	await engine.compile({ device });
	return engine;
}

function device(options: FakeDeviceOptions = {}) {
	return createFakeDevice(options);
}

describe("sandometer", () => {
	test("an unattached probe leaves the command stream untouched", async () => {
		const { device: gpu, log } = device();
		const engine = await engineOn(gpu);

		const descriptor = { label: "work" };
		engine.submit((encoder) => {
			encoder.compute(descriptor, () => {});
		});

		expect(log.computePasses).toHaveLength(1);
		// Identity, not equality: nothing wrapped or copied the descriptor.
		expect(log.computePasses[0]).toBe(descriptor);
		expect(log.computePasses[0]!.timestampWrites).toBeUndefined();
		expect(log.querySets).toHaveLength(0);
		expect(log.querySetResolves).toHaveLength(0);
	});

	test("attach returns null when the device lacks timestamp-query", async () => {
		const { device: gpu, log } = device();
		const engine = await engineOn(gpu);

		expect(engine.attachSandometer()).toBeNull();

		const descriptor = { label: "work" };
		engine.submit((encoder) => encoder.compute(descriptor, () => {}));
		// Unsupported must mean uninstrumented, not zero-filled results.
		expect(log.computePasses[0]).toBe(descriptor);
		expect(log.querySets).toHaveLength(0);
	});

	test("an attached probe stamps each pass and resolves once", async () => {
		const { device: gpu, log } = device({ features: ["timestamp-query"] });
		const engine = await engineOn(gpu);
		const probe = engine.attachSandometer({ capacity: 8 });
		expect(probe).not.toBeNull();

		engine.submit((encoder) => {
			encoder.compute({ label: "a" }, () => {});
			encoder.compute({ label: "b" }, () => {});
		});

		expect(log.querySets[0]!.count).toBe(16);
		expect(log.computePasses).toHaveLength(2);
		const first = log.computePasses[0]!.timestampWrites!;
		const second = log.computePasses[1]!.timestampWrites!;
		expect(first.beginningOfPassWriteIndex).toBe(0);
		expect(first.endOfPassWriteIndex).toBe(1);
		expect(second.beginningOfPassWriteIndex).toBe(2);
		expect(second.endOfPassWriteIndex).toBe(3);
		// One resolve for the whole submission, covering both passes.
		expect(log.querySetResolves).toEqual([{ first: 0, count: 4 }]);
	});

	test("stamps compute and render passes in submission order", async () => {
		const { device: gpu, log } = device({
			features: ["timestamp-query"],
			timestamps: [0n, 2_000n, 3_000n, 9_000n],
		});
		const engine = await engineOn(gpu);
		const probe = engine.attachSandometer({ capacity: 4 })!;

		engine.submit((encoder) => {
			encoder.compute({ label: "simulate" }, () => {});
			encoder.render({ label: "draw", colorAttachments: [] }, () => {});
		});

		expect(log.computePasses[0]!.timestampWrites!.beginningOfPassWriteIndex).toBe(0);
		expect(log.renderPasses[0]!.timestampWrites!.beginningOfPassWriteIndex).toBe(2);
		// One query set and one resolve span both pass kinds.
		expect(log.querySetResolves).toEqual([{ first: 0, count: 4 }]);

		const report = await probe.read();
		expect(report.passes.map((p) => [p.kind, p.label, p.durationNs])).toEqual([
			["compute", "simulate", 2_000],
			["render", "draw", 6_000],
		]);
	});

	test("an unattached probe leaves render passes untouched", async () => {
		const { device: gpu, log } = device();
		const engine = await engineOn(gpu);

		const descriptor = { label: "draw", colorAttachments: [] };
		engine.submit((encoder) => encoder.render(descriptor, () => {}));

		expect(log.renderPasses[0]).toBe(descriptor);
		expect(log.renderPasses[0]!.timestampWrites).toBeUndefined();
	});

	test("durations and resolution come from the resolved timestamps", async () => {
		const { device: gpu } = device({
			features: ["timestamp-query"],
			timestamps: [0n, 5_000n, 10_000n, 10_400n],
		});
		const engine = await engineOn(gpu);
		const probe = engine.attachSandometer({ capacity: 4 })!;

		engine.submit((encoder) => {
			encoder.compute({ label: "slow" }, () => {});
			encoder.compute({ label: "fast" }, () => {});
		});

		const report = await probe.read();
		expect(report.passes.map((p) => [p.label, p.durationNs])).toEqual([
			["slow", 5_000],
			["fast", 400],
		]);
		expect(report.gpuNs).toBe(5_400);
		// 0…5 000 and 10 000…10 400: 5 µs of the 10.4 µs span is between passes.
		expect(report.spanNs).toBe(10_400);
		expect(report.passes.map((p) => p.offsetNs)).toEqual([0, 10_000]);
		expect(report.resolutionNs).toBe(400);
		expect(report.skipped).toBe(0);
	});

	test("benchmarks can retain equal nonzero timestamps without counting invalid pairs", async () => {
		const { device: gpu } = device({
			features: ["timestamp-query"],
			timestamps: [100_000n, 100_000n, 100_000n, 200_000n, 0n, 0n, 400_000n, 300_000n],
		});
		const engine = await engineOn(gpu);
		const probe = engine.attachSandometer({ capacity: 4 })!;
		const submit = () => engine.submit(encoder => {
			for (let i = 0; i < 4; i++) encoder.compute({}, () => {});
		});
		submit();
		expect((await probe.read()).passes.map(p => p.index)).toEqual([1]);
		submit();
		const report = await probe.read({ keepEqualTimestamps: true });
		expect(report.passes.map(p => [p.index,p.durationNs])).toEqual([[0,0],[1,100_000]]);
		expect(report.resolutionNs).toBe(100_000);
		expect(report.gpuNs).toBe(100_000);
	});

	test("passes beyond capacity run untimed and are counted", async () => {
		const { device: gpu, log } = device({
			features: ["timestamp-query"],
			timestamps: [0n, 1_000n],
		});
		const engine = await engineOn(gpu);
		const probe = engine.attachSandometer({ capacity: 1 })!;

		engine.submit((encoder) => {
			encoder.compute({ label: "a" }, () => {});
			encoder.compute({ label: "b" }, () => {});
			encoder.compute({ label: "c" }, () => {});
		});

		expect(log.computePasses[0]!.timestampWrites).toBeDefined();
		expect(log.computePasses[1]!.timestampWrites).toBeUndefined();
		expect(log.computePasses[2]!.timestampWrites).toBeUndefined();

		const report = await probe.read();
		expect(report.passes).toHaveLength(1);
		expect(report.skipped).toBe(2);
	});

	test("a descriptor with its own timestampWrites is not overwritten", async () => {
		const { device: gpu, log } = device({ features: ["timestamp-query"] });
		const engine = await engineOn(gpu);
		engine.attachSandometer({ capacity: 4 });

		const own = {
			querySet: {} as GPUQuerySet,
			beginningOfPassWriteIndex: 40,
			endOfPassWriteIndex: 41,
		};
		engine.submit((encoder) => encoder.compute({ label: "owned", timestampWrites: own }, () => {}));

		expect(log.computePasses[0]!.timestampWrites).toBe(own);
	});

	test("detaching restores the original command stream", async () => {
		const { device: gpu, log } = device({ features: ["timestamp-query"] });
		const engine = await engineOn(gpu);
		engine.attachSandometer({ capacity: 4 });
		engine.detachSandometer();

		const descriptor = { label: "work" };
		engine.submit((encoder) => encoder.compute(descriptor, () => {}));

		expect(log.computePasses[0]).toBe(descriptor);
		expect(log.querySetResolves).toHaveLength(0);
	});

	test("a submission with no compute passes resolves nothing", async () => {
		const { device: gpu, log } = device({ features: ["timestamp-query"] });
		const engine = await engineOn(gpu);
		const probe = engine.attachSandometer()!;

		engine.submit(() => {});

		expect(log.querySetResolves).toHaveLength(0);
		const report = await probe.read();
		expect(report.passes).toEqual([]);
		expect(report.gpuNs).toBe(0);
	});
});
