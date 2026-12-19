import { describe, expect, test } from "bun:test";
import { scope, wgsl } from "@schema-pop/schema";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Sandblaster } from "../src";
import { SandblasterRuntime } from "../src/runtime";
import { runtimeArtifactModule, runtimeRecordModule, toRuntimeArtifact } from "../src/runtime/project";
import { GPU_BUFFER_USAGE } from "../src/gpu";
import { createFakeDevice } from "./fakeDevice";

function linkedArtifact(): string {
	const $ = scope({
		...wgsl.import(),
		Op: { value: "u32" },
	});
	const engine = Sandblaster.create($);
	const op = engine.buffer(engine.type("Op"), { label: "op", size: 1024 });
	const weights = engine.buffer(engine.type("u32"), { label: "weights" });
	const state = engine.buffer(engine.type("u32[]"), { label: "state", count: 3 });
	engine.compute({
		label: "runtime-bindings",
		resources: {
			op: {
				resource: op,
				buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: 4 },
				size: 4,
			},
			state,
			weights: {
				resource: weights,
				group: 1,
				buffer: { type: "read-only-storage" },
			},
		},
		compute: { workgroupSize: [8, 2, 1], code: "" },
	});
	return engine.serialize(engine.link());
}

describe("runtime artifact", () => {
	test("selects named programs and preserves sparse resource IDs", () => {
		const linked = JSON.parse(linkedArtifact());
		linked.buffers.unshift({ ...linked.buffers[0], label: "unused", resourceId: 7 });
		linked.programs.push({ kind: "render", label: "screen" });
		linked.buffers[1].resourceId = 42;
		linked.programs[0].manifest.bindings.find((b: {name: string}) => b.name === "op").resourceId = 42;
		const options = { programs: ["runtime-bindings"] };
		const subset = toRuntimeArtifact(linked, options);
		expect(subset.buffers.map(b => b.resourceId)).toEqual([42, 1, 2]);
		expect(subset.programs[0]!.bindings.find(b => b.name === "op")!.resourceId).toBe(42);
		expect(() => toRuntimeArtifact(linked, { programs: ["missing"] })).toThrow(/exactly one/);
		expect(() => toRuntimeArtifact(linked, { programs: [] })).toThrow(/distinct/);
		expect(() => toRuntimeArtifact(linked, { programs: ["screen"] })).toThrow(/render program/);
		expect(() => toRuntimeArtifact(linked, { programs: ["screen", "screen"] })).toThrow(/distinct/);
		linked.buffers.pop();
		expect(() => toRuntimeArtifact(linked, options)).toThrow(/Missing buffer/);
	});

	test("selection cannot silently discard texture bindings or ambiguous labels", () => {
		const linked = JSON.parse(linkedArtifact());
		const options = { programs: ["runtime-bindings"] };
		linked.programs[0].manifest.bindings[0].kind = "texture";
		expect(() => toRuntimeArtifact(linked, options)).toThrow(/binds texture/);
		linked.programs.push(linked.programs[0]);
		expect(() => toRuntimeArtifact(linked, options)).toThrow(/exactly one/);
	});

	test("projects buffers and bindings with every layout decision resolved", () => {
		const artifact = toRuntimeArtifact(linkedArtifact());
		expect(artifact).toMatchObject({ format: "sandblaster-runtime", version: 1 });
		expect(artifact.buffers.map((buffer) => [buffer.label, buffer.count, buffer.physicalStride])).toEqual([
			["op", 1, 4],
			["weights", 1, 4],
			["state", 3, 4],
		]);
		const program = artifact.programs[0]!;
		expect(program.label).toBe("runtime-bindings");
		expect(program.workgroupSize).toEqual([8, 2, 1]);
		expect(program.groups).toEqual([0, 1]);
		const op = program.bindings.find((binding) => binding.name === "op")!;
		expect(op).toMatchObject({
			group: 0,
			buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: 4 },
			offset: 0,
			size: 4,
		});
		expect(program.bindings.find((binding) => binding.name === "weights")!.size).toBe(-1);
	});

	test("prints a typed module that evaluates back to the same artifact", async () => {
		const artifact = toRuntimeArtifact(linkedArtifact());
		const source = runtimeArtifactModule(artifact, "demoArtifact", "../src/runtime/types.ts");
		expect(source).toContain("export const demoArtifact: RuntimeArtifact = {");
		const url = `data:text/javascript,${encodeURIComponent(source.replace(/^import type .*$/m, "").replace(": RuntimeArtifact", ""))}`;
		const module = await import(url);
		expect(module.demoArtifact).toEqual(artifact);
	});
});

describe("SandblasterRuntime", () => {
	test("materializes buffers with usage inferred from bindings and options", async () => {
		const runtime = SandblasterRuntime.fromArtifact(toRuntimeArtifact(linkedArtifact()), {
			// Runtime-only fields are not in the artifact, as with Sandblaster.fromArtifact().
			buffers: [{ label: "state", readback: true }, { label: "op", size: 1024 }],
		});
		const { device, log } = createFakeDevice();
		const result = await runtime.compile({ device });
		expect(result).toMatchObject({ status: "ok", total: 1, ok: 1, failed: 0 });
		expect(runtime.state).toBe("ready");

		const sizes = Object.fromEntries(log.buffers.map((buffer) => [buffer.label, buffer.size]));
		expect(sizes).toEqual({ op: 1024, weights: 4, state: 12 });
		const usage = (label: string) => Number(log.buffers.find((buffer) => buffer.label === label)!.usage);
		expect(usage("op")).toBe(GPU_BUFFER_USAGE.COPY_DST | GPU_BUFFER_USAGE.UNIFORM);
		expect(usage("state")).toBe(GPU_BUFFER_USAGE.COPY_DST | GPU_BUFFER_USAGE.COPY_SRC | GPU_BUFFER_USAGE.STORAGE);
		expect(runtime.resource("state").compiledInfo).toMatchObject({ count: 3, physicalStride: 4, byteSize: 12 });

		runtime.resource("state").writeBytes(Uint8Array.of(1, 2, 3, 4), 4);
		expect(log.writes.at(-1)).toMatchObject({ offset: 4, bytes: Uint8Array.of(1, 2, 3, 4) });
		const bytes = await runtime.resource("state").readBytes(4, 6);
		expect(bytes.byteLength).toBe(6);
		await expect(runtime.resource("op").readBytes()).rejects.toThrow(/readback: true/);
	});

	test("binds dynamic offsets by name and caches resource-override bind groups", async () => {
		const runtime = SandblasterRuntime.fromArtifact(toRuntimeArtifact(linkedArtifact()));
		const program = runtime.computeProgram("runtime-bindings");
		const { device, log } = createFakeDevice();
		await runtime.compile({ device });

		const page = device.createBuffer({ size: 64, usage: GPU_BUFFER_USAGE.STORAGE });
		const compiledBindGroups = log.bindGroups.length;
		runtime.submit((encoder) => {
			encoder.compute({}, (pass) => {
				pass.run(program, { workgroups: [1, 1, 1] }, {
					dynamicOffsets: [{ name: "op", offset: 256 }],
					resources: [{ name: "weights", buffer: page }],
				});
				pass.run(program, { workgroups: [2, 1, 1] }, {
					dynamicOffsets: [{ name: "op", offset: 512 }],
					resources: [{ name: "weights", buffer: page }],
				});
				pass.run(program, { workgroups: [3, 1, 1] });
			});
		});

		expect(log.submits).toBe(1);
		expect(log.computePassEnds).toBe(1);
		expect(log.dispatches).toEqual([[1, 1, 1], [2, 1, 1], [3, 1, 1]]);
		// One override group for the page, reused by the second dispatch.
		expect(log.bindGroups).toHaveLength(compiledBindGroups + 1);
		const group0 = log.bindGroupSets.filter((entry) => entry.group === 0);
		expect(group0.map((entry) => entry.dynamicOffsets)).toEqual([[256], [512], [0]]);
		const group1 = log.bindGroupSets.filter((entry) => entry.group === 1);
		expect(group1[0]!.bindGroup).toBe(group1[1]!.bindGroup);
		expect(group1[2]!.bindGroup).not.toBe(group1[0]!.bindGroup);
	});

	test("rejects unknown names instead of ignoring them", async () => {
		const artifact = toRuntimeArtifact(linkedArtifact());
		expect(() => SandblasterRuntime.fromArtifact(artifact, { buffers: [{ label: "stat", readback: true }] }))
			.toThrow(/matches 0 artifact buffers/);
		const runtime = SandblasterRuntime.fromArtifact(artifact);
		const { device } = createFakeDevice();
		await runtime.compile({ device });
		const program = runtime.computeProgram("runtime-bindings");
		expect(() => runtime.submit((encoder) => encoder.compute({}, (pass) =>
			pass.run(program, { workgroups: [1, 1, 1] }, { resources: [{ name: "weight", buffer: runtime.resource("weights").gpu }] })
		))).toThrow(/no buffer resource named 'weight'/);
		expect(() => runtime.submit((encoder) => encoder.compute({}, (pass) =>
			pass.run(program, { workgroups: [1, 1, 1] }, { dynamicOffsets: [{ name: "state", offset: 256 }] })
		))).toThrow(/does not declare hasDynamicOffset/);
	});

	test("collects per-program failures and rolls back", async () => {
		const runtime = SandblasterRuntime.fromArtifact(toRuntimeArtifact(linkedArtifact()));
		const { device } = createFakeDevice({
			shaderDiagnostics: { "runtime-bindings": [{ type: "error", message: "boom", lineNum: 3, linePos: 7 }] },
		});
		const result = await runtime.compile({ device });
		expect(result).toMatchObject({ status: "failed", failed: 1 });
		expect(result.programs[0]!.message).toContain("[3:7] boom");
		expect(runtime.state).toBe("defining");
		expect(() => runtime.resource("op").gpu).toThrow(/before compile/);
	});
});

describe("runtime record codecs", () => {
	test("follow the artifact's own (autoSorted) layout plan", async () => {
		const $ = scope({
			...wgsl.import(),
			Mode: "'prefill' | 'decode' | 'continuation'",
			Record: { a: "u32", mode: "Mode = 'prefill'", scale: "f32", b: "i32" },
		});
		const engine = Sandblaster.create($, { schema: { autoSort: true } });
		const record = engine.buffer(engine.type("Record"), { label: "record" });
		engine.compute({ label: "use", resources: { record }, compute: { workgroupSize: 1, code: "" } });
		const artifact = JSON.parse(engine.serialize(engine.link()));
		const plan = artifact.buffers[0].plan.types.find((type: { name: string }) => type.name === "Record");
		const offsets = Object.fromEntries(plan.fields.map((field: { name: string; offset: number }) => [field.name, field.offset]));

		const dir = await mkdtemp(join(tmpdir(), "sandblaster-records-"));
		try {
			const file = join(dir, "records.ts");
			await writeFile(file, runtimeRecordModule(artifact, ["Record"]));
			const codec = await import(file);
			expect(codec.SIZEOF_Record).toBe(plan.paddedSize ?? plan.size);
			const view = new DataView(new ArrayBuffer(codec.SIZEOF_Record));
			codec.serializeRecord({ a: 7, mode: "continuation", scale: 1.5, b: -3 }, view, 0);
			expect(view.getUint32(offsets.a, true)).toBe(7);
			expect(view.getUint8(offsets.mode)).toBe(2);
			expect(view.getFloat32(offsets.scale, true)).toBe(1.5);
			expect(view.getInt32(offsets.b, true)).toBe(-3);
			expect(codec.deserializeRecord(view, 0)).toEqual({ a: 7, mode: "continuation", scale: 1.5, b: -3 });
			view.setUint8(offsets.mode, 9);
			expect(() => codec.deserializeRecord(view, 0)).toThrow(/Unknown Mode value 9/);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});
