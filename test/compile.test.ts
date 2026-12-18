import { describe, expect, test } from "bun:test";
import { scope } from "@schema-pop/schema";
import { Sandblaster, type ProgramCompileResult } from "../src";
import { GPU_BUFFER_USAGE } from "../src/gpu";
import { wgsl } from "@schema-pop/schema"
import {
	createFakeDevice,
	type FakeCompilationMessage,
} from "./fakeDevice";

const wgslError = (lineNum: number, linePos: number, message: string): FakeCompilationMessage => ({
	message,
	type: "error",
	lineNum,
	linePos,
	length: 0,
});

const wgslWarning = (lineNum: number, linePos: number, message: string): FakeCompilationMessage => ({
	message,
	type: "warning",
	lineNum,
	linePos,
	length: 0,
});

describe("Sandblaster compile lifecycle", () => {
	test("supports the strict-CSP interpreted runtime codec", async () => {
		const $ = scope({
			...wgsl.import(),
			Value: { n: "u32" },
		});
		const engine = Sandblaster.create($, { codec: "interpreted" });
		const value = engine.buffer(engine.type("Value"), { value: { n: 7 } });
		engine.compute({
			resources: { value },
			compute: { workgroupSize: 1, code: "" },
		});
		const { device } = createFakeDevice();

		await engine.compile({ device });
		expect(engine.state).toBe("ready");
	});

	test("materializes buffers, groups and compute pipelines", async () => {
		const $ = scope({
			...wgsl.import(),
			Result: { sumFixed: "au32 = 0" },
		});
		const engine = Sandblaster.create($);
		const Result = engine.type("Result");
		const params = engine.type({ id: "global_invocation_id" });
		const result = engine.buffer(Result, {
			label: "result",
			value: { sumFixed: 0 },
			readback: true,
		});
		const compute = engine.compute({
			label: "pi",
			resources: {
				result: { resource: result, group: 2 },
			},
			compute: {
				params,
				workgroupSize: 64,
				code: "atomicAdd(&result.sumFixed, id.x);",
			},
		});
		const { device, log } = createFakeDevice();
		await engine.compile({ device });

		expect(engine.state).toBe("ready");
		expect(result.ready).toBe(true);
		expect(compute.ready).toBe(true);
		expect(log.buffers).toHaveLength(1);
		expect(log.shaders).toHaveLength(1);
		expect(log.pipelines).toHaveLength(1);
		// group 0 and 1 are empty; group 2 contains the result buffer.
		expect(log.bindGroupLayouts).toHaveLength(2);
		expect([...(log.pipelineLayouts[0]!.bindGroupLayouts as Iterable<unknown>)]).toHaveLength(3);

		engine.computePass((pass) => {
			pass.run(compute, { items: 129 });
		});
		expect(log.dispatches).toEqual([[3, 1, 1]]);
		expect(log.submits).toBe(1);

		expect(() => engine.buffer(Result)).toThrow("state is 'ready'");
	});

	test("batches compute passes with named dynamic offsets and cached resource overrides", async () => {
		const $ = scope({
			...wgsl.import(),
			Op: { value: "u32" },
		});
		const engine = Sandblaster.create($);
		const op = engine.buffer(engine.type("Op"), { size: 1024 });
		const weights = engine.buffer(engine.type("u32"), { label: "default-weight" });
		const compute = engine.compute({
			label: "runtime-bindings",
			resources: {
				op: {
					resource: op,
					buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: 4 },
					size: 4,
				},
				weights: {
					resource: weights,
					group: 1,
					buffer: { type: "read-only-storage" },
				},
			},
			compute: { workgroupSize: 1, code: "" },
		});
		const { device, log } = createFakeDevice();
		await engine.compile({ device });

		const page = device.createBuffer({ size: 64, usage: GPU_BUFFER_USAGE.STORAGE });
		const compiledBindGroups = log.bindGroups.length;
		engine.submit((encoder) => {
			encoder.compute({}, (pass) => {
				pass.run(compute, { workgroups: [1] }, {
					dynamicOffsets: { op: 256 },
					resources: { weights: page },
				});
				pass.run(compute, { workgroups: [1] }, {
					dynamicOffsets: { op: 512 },
					resources: { weights: page },
				});
			});
		});

		expect(log.submits).toBe(1);
		expect(log.dispatches).toEqual([[1, 1, 1], [1, 1, 1]]);
		// The first runtime page creates one group-1 override; the second dispatch reuses it.
		expect(log.bindGroups).toHaveLength(compiledBindGroups + 1);
		const group0Sets = log.bindGroupSets.filter((entry) => entry.group === 0);
		expect(group0Sets.map((entry) => entry.dynamicOffsets)).toEqual([[256], [512]]);
		const group1Sets = log.bindGroupSets.filter((entry) => entry.group === 1);
		expect(group1Sets[0]!.bindGroup).toBe(group1Sets[1]!.bindGroup);
	});

	test("caches override bind groups per buffer and offset, and still rejects unknown names", async () => {
		const $ = scope({ ...wgsl.import() });
		const engine = Sandblaster.create($);
		const weights = engine.buffer(engine.type("u32"), { label: "default-weight" });
		const compute = engine.compute({
			resources: { weights: { resource: weights, buffer: { type: "read-only-storage" } } },
			compute: { workgroupSize: 1, code: "" },
		});
		const { device, log } = createFakeDevice();
		await engine.compile({ device });
		const a = device.createBuffer({ size: 1024, usage: GPU_BUFFER_USAGE.STORAGE });
		const b = device.createBuffer({ size: 1024, usage: GPU_BUFFER_USAGE.STORAGE });
		const before = log.bindGroups.length;
		const run = (resource: unknown) =>
			engine.submit((encoder) => {
				encoder.compute({}, (pass) => {
					pass.run(compute, { workgroups: [1] }, { resources: { weights: resource } } as never);
				});
			});
		run(a);
		run(b);
		run({ buffer: a, offset: 256 });
		run(a);
		run({ buffer: a, offset: 256 });
		// a, b i (a, 256) to trzy różne grupy; powtórki biorą je z cache.
		expect(log.bindGroups).toHaveLength(before + 3);
		const sets = log.bindGroupSets.slice(-5).map((entry) => entry.bindGroup);
		expect(sets[3]).toBe(sets[0]);
		expect(sets[4]).toBe(sets[2]);
		expect(() =>
			engine.submit((encoder) => {
				encoder.compute({}, (pass) => {
					pass.run(compute, { workgroups: [1] }, { resources: { weigths: a } } as never);
				});
			}),
		).toThrow(/has no buffer resource named 'weigths'/);
	});
});

describe("encoding into a foreign command encoder", () => {
	async function migrationEngine(device: GPUDevice) {
		const $ = scope({ ...wgsl.import(), Cell: { value: "u32" } });
		const engine = Sandblaster.create($);
		const cells = engine.buffer(engine.type("Cell"), { count: 8 });
		const step = engine.compute({
			label: "step",
			resources: { cells },
			compute: { workgroupSize: 4, code: "" },
		});
		await engine.compile({ device });
		return { engine, step };
	}

	test("records passes without owning the encoder", async () => {
		const { device, log } = createFakeDevice();
		const { engine, step } = await migrationEngine(device);

		// The legacy side owns this encoder: Sandblaster must not finish or
		// submit it, and must not create one of its own.
		const encodersBefore = log.commandEncoders;
		const foreign = device.createCommandEncoder({ label: "legacy-frame" });

		engine.encodeComputePass(foreign, (pass) => {
			pass.run(step, { items: 8 });
		}, { label: "sandblaster-a" });
		engine.encodeComputePass(foreign, (pass) => {
			pass.run(step, { workgroups: [2] });
		}, { label: "sandblaster-b" });

		expect(log.commandEncoders).toBe(encodersBefore + 1);
		expect(log.computePasses.map((pass) => pass.label))
			.toEqual(["sandblaster-a", "sandblaster-b"]);
		expect(log.computePassEnds).toBe(2);
		expect(log.dispatches).toEqual([[2, 1, 1], [2, 1, 1]]);
		// Nothing was submitted: the owner still holds an unfinished encoder.
		expect(log.submits).toBe(0);

		device.queue.submit([foreign.finish()]);
		expect(log.submits).toBe(1);
	});

	test("binds the same groups as an engine-owned pass", async () => {
		const { device, log } = createFakeDevice();
		const { engine, step } = await migrationEngine(device);

		engine.computePass((pass) => pass.run(step, { workgroups: [1] }));
		const owned = log.bindGroupSets.splice(0);

		const foreign = device.createCommandEncoder();
		engine.encodeComputePass(foreign, (pass) => pass.run(step, { workgroups: [1] }));

		expect(log.bindGroupSets).toEqual(owned);
	});

	test("an attached probe instruments foreign passes under caller-driven timing", async () => {
		const { device, log } = createFakeDevice({
			features: ["timestamp-query"],
			timestamps: [0n, 3_000n],
		});
		const { engine, step } = await migrationEngine(device);
		const probe = engine.attachSandometer({ capacity: 4 })!;

		const foreign = device.createCommandEncoder();
		probe.beginFrame();
		engine.encodeComputePass(foreign, (pass) => pass.run(step, { workgroups: [1] }), {
			label: "measured",
		});
		probe.resolve(foreign);
		device.queue.submit([foreign.finish()]);

		expect(log.computePasses.at(-1)!.timestampWrites).toBeDefined();
		expect(log.querySetResolves).toEqual([{ first: 0, count: 2 }]);

		const report = await probe.read();
		expect(report.passes).toEqual([
			{ index: 0, kind: "compute", label: "measured", durationNs: 3_000, offsetNs: 0 },
		]);
	});

	test("refuses to encode before compile and after destroy", async () => {
		const { device } = createFakeDevice();
		const $ = scope({ ...wgsl.import(), Cell: { value: "u32" } });
		const engine = Sandblaster.create($);
		const cells = engine.buffer(engine.type("Cell"));
		const step = engine.compute({
			resources: { cells },
			compute: { workgroupSize: 1, code: "" },
		});

		const encoder = device.createCommandEncoder();
		expect(() => engine.encodeComputePass(encoder, () => {}))
			.toThrow("state is 'defining'");

		await engine.compile({ device });
		engine.encodeComputePass(encoder, (pass) => pass.run(step, { workgroups: [1] }));

		engine.destroy();
		expect(() => engine.encodeComputePass(encoder, () => {}))
			.toThrow("state is 'destroyed'");
	});
});

describe("aggregated shader compilation", () => {
	test("aggregates WGSL failures across programs instead of stopping at the first", async () => {
		const $ = scope({
			...wgsl.import(),
			Value: { n: "u32" },
		});
		const engine = Sandblaster.create($);
		const value = engine.buffer(engine.type("Value"), { value: { n: 0 } });
		engine.compute({
			label: "first",
			resources: { value },
			compute: { workgroupSize: 1, code: "bad syntax(" },
		});
		engine.compute({
			label: "second",
			resources: { value },
			compute: { workgroupSize: 1, code: "nope;" },
		});
		const { device, log } = createFakeDevice({
			shaderDiagnostics: {
				first: [wgslError(1, 1, "expected '}'")],
				second: [wgslError(2, 3, "expected expression"), wgslWarning(3, 1, "unused")],
			},
		});

		const result = await engine.compile({ device });

		expect(result.status).toBe("failed");
		expect(result.total).toBe(2);
		expect(result.ok).toBe(0);
		expect(result.failed).toBe(2);
		expect(result.programs).toHaveLength(2);

		const first = result.programs[0] as Extract<ProgramCompileResult, { status: "failed" }>;
		expect(first).toMatchObject({ status: "failed", kind: "compute", label: "first", phase: "wgsl" });
		expect(first.errors).toEqual([
			expect.objectContaining({ type: "error", message: "expected '}'", lineNum: 1, linePos: 1 }),
		]);
		expect(first.source).toContain("bad syntax");

		const second = result.programs[1] as Extract<ProgramCompileResult, { status: "failed" }>;
		expect(second.errors).toEqual([
			expect.objectContaining({ message: "expected expression", lineNum: 2, linePos: 3 }),
		]);
		// Warnings on a failed program are dropped from errors.
		expect(second.errors).toHaveLength(1);

		// Every program was still attempted (compilation did not stop early).
		expect(log.shaders).toHaveLength(2);
		// Full rollback: the engine returns to 'defining'.
		expect(engine.state).toBe("defining");
	});

	test("reports partial success and rolls back buffers and programs", async () => {
		const $ = scope({
			...wgsl.import(),
			Value: { n: "u32" },
		});
		const engine = Sandblaster.create($);
		const value = engine.buffer(engine.type("Value"), { value: { n: 0 } });
		const good = engine.compute({
			label: "good",
			resources: { value },
			compute: { workgroupSize: 1, code: "" },
		});
		const bad = engine.compute({
			label: "bad",
			resources: { value },
			compute: { workgroupSize: 1, code: "oops" },
		});
		const { device } = createFakeDevice({
			shaderDiagnostics: { bad: [wgslError(1, 1, "boom")] },
		});

		const result = await engine.compile({ device });

		expect(result.status).toBe("partial");
		expect(result.ok).toBe(1);
		expect(result.failed).toBe(1);
		expect(result.programs[0]).toMatchObject({ status: "compiled", label: "good" });
		expect(result.programs[1]).toMatchObject({ status: "failed", label: "bad", phase: "wgsl" });

		// Even the successful program is rolled back.
		expect(engine.state).toBe("defining");
		expect(good.ready).toBe(false);
		expect(bad.ready).toBe(false);
		expect(value.ready).toBe(false);
	});

	test("reports a fully successful compile with per-program entries", async () => {
		const $ = scope({
			...wgsl.import(),
			Value: { n: "u32" },
		});
		const engine = Sandblaster.create($);
		const value = engine.buffer(engine.type("Value"), { value: { n: 0 } });
		engine.compute({
			label: "ok",
			resources: { value },
			compute: { workgroupSize: 1, code: "" },
		});
		const { device } = createFakeDevice();

		const result = await engine.compile({ device });

		expect(result.status).toBe("ok");
		expect(result.total).toBe(1);
		expect(result.ok).toBe(1);
		expect(result.failed).toBe(0);
		expect(result.programs[0]).toMatchObject({ status: "compiled", kind: "compute", label: "ok" });
		expect(result.elapsedMs).toBeGreaterThanOrEqual(0);
		expect(engine.state).toBe("ready");
	});

	test("can recover: a later compile after an aggregated failure succeeds", async () => {
		const $ = scope({
			...wgsl.import(),
			Value: { n: "u32" },
		});
		const engine = Sandblaster.create($);
		const value = engine.buffer(engine.type("Value"), { value: { n: 0 } });
		engine.compute({
			label: "prog",
			resources: { value },
			compute: { workgroupSize: 1, code: "" },
		});
		const diagnostics: Record<string, FakeCompilationMessage[]> = {
			prog: [wgslError(1, 1, "boom")],
		};
		const { device } = createFakeDevice({ shaderDiagnostics: diagnostics });

		const first = await engine.compile({ device });
		expect(first.status).toBe("failed");
		expect(engine.state).toBe("defining");

		delete diagnostics.prog;
		const second = await engine.compile({ device });
		expect(second.status).toBe("ok");
		expect(engine.state).toBe("ready");
	});

	test("aggregates validate and pipeline failures alongside wgsl failures", async () => {
		const $ = scope({
			...wgsl.import(),
			Value: { n: "u32" },
		});
		const engine = Sandblaster.create($);
		engine.compute({
			label: "huge",
			resources: {},
			// Exceeds the fake device's maxComputeWorkgroupSizeX of 256.
			compute: { workgroupSize: 512, code: "" },
		});
		engine.compute({
			label: "pipe",
			resources: {},
			compute: { workgroupSize: 1, code: "" },
		});
		engine.compute({
			label: "fine",
			resources: {},
			compute: { workgroupSize: 1, code: "" },
		});
		const { device } = createFakeDevice({
			pipelineFailures: ["pipe"],
		});

		const result = await engine.compile({ device });

		expect(result.status).toBe("partial");
		expect(result.ok).toBe(1);
		expect(result.failed).toBe(2);
		const byLabel = new Map(result.programs.map((program) => [program.label, program]));
		expect(byLabel.get("huge")).toMatchObject({ status: "failed", phase: "validate" });
		expect(byLabel.get("pipe")).toMatchObject({ status: "failed", phase: "pipeline" });
		expect(byLabel.get("fine")).toMatchObject({ status: "compiled" });
		// All three programs were attempted.
		expect(
			(byLabel.get("huge") as Extract<ProgramCompileResult, { status: "failed" }>).errors[0]!.message,
		).toMatch(/exceeds device limits/);
		expect(
			(byLabel.get("pipe") as Extract<ProgramCompileResult, { status: "failed" }>).errors[0]!.message,
		).toMatch(/pipeline rejected/);
		expect(engine.state).toBe("defining");
	});

	test("still throws on fatal errors like buffer materialization", async () => {
		const $ = scope({
			...wgsl.import(),
			Value: { n: "u32" },
		});
		const engine = Sandblaster.create($);
		const { device } = createFakeDevice();
		const tiny = device.createBuffer({
			size: 1,
			usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST,
		});
		engine.buffer(engine.type("Value"), { buffer: tiny });
		engine.compute({
			resources: {},
			compute: { workgroupSize: 1, code: "" },
		});

		await expect(engine.compile({ device })).rejects.toThrow(/has 1 bytes/);
		expect(engine.state).toBe("defining");
	});
});
