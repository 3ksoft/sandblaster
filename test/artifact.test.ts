import { describe, expect, test } from "bun:test";
import { scope } from "@schema-pop/schema";
import { Sandblaster } from "../src";
import { createFakeDevice } from "./fakeDevice";
import { GPU_BUFFER_USAGE } from "../src/gpu";
import { wgsl } from "@schema-pop/schema"

function defineEngine(count = 2) {
	const $ = scope({
		...wgsl.import(),
		Value: { n: "u32" },
	});
	const engine = Sandblaster.create($);
	const value = engine.buffer(engine.type("Value"), {
		count,
		value: Array.from({ length: count }, (_, n) => ({ n })),
	});
	const compute = engine.compute({
		label: "aot",
		resources: { value },
		compute: {
			workgroupSize: 64,
			constants: { SCALE: 2 },
			code: "",
		},
	});
	return { engine, value, compute };
}

describe("Sandblaster linked artifacts", () => {
	test("roundtrips link -> serialize -> deserialize -> compile without relinking", async () => {
		const build = defineEngine();
		const linked = build.engine.link();
		const serialized = build.engine.serialize(linked);
		const json = JSON.parse(serialized);

		expect(json).toMatchObject({ format: "sandblaster", version: 1 });
		expect(json.buffers).toHaveLength(1);
		expect(json.buffers[0]).toMatchObject({
			kind: "buffer",
			resourceId: 0,
			typeName: "Value",
			representation: "native",
			count: 2,
		});
		expect(json.buffers[0].plan.types.length).toBeGreaterThan(0);
		expect(json.programs[0].handle).toBeUndefined();
		expect(json.programs[0].module).toBeUndefined();
		expect(json.programs[0].plan).toBeUndefined();

		const runtime = defineEngine();
		runtime.engine.deserialize(json);
		expect(runtime.compute.source).toBe(build.compute.source);
		expect(runtime.compute.manifest).toEqual(build.compute.manifest);

		// The artifact is authoritative after deserialize(): compile must neither
		// invoke link() nor consult the original pipeline descriptor again.
		(runtime.engine as any).link = () => {
			throw new Error("runtime link must not run");
		};
		(runtime.compute.descriptor!.compute as any).constants = { SCALE: 999 };

		const { device, log } = createFakeDevice();
		const result = await runtime.engine.compile({ device });
		expect(result.status).toBe("ok");
		expect(runtime.engine.state).toBe("ready");
		expect(log.pipelines[0]?.compute.constants).toEqual({ SCALE: 2 });
	});

	test("rejects an artifact whose physical buffer contract no longer matches", () => {
		const build = defineEngine(2);
		const serialized = build.engine.serialize(build.engine.link());
		const runtime = defineEngine(3);
		expect(() => runtime.engine.deserialize(serialized)).toThrow(/buffer 0 does not match/);
	});

	test("records buffer labels so artifacts stay addressable by name", () => {
		const $ = scope({ ...wgsl.import(), Value: { n: "u32" } });
		const engine = Sandblaster.create($);
		const value = engine.buffer(engine.type("Value"), { label: "state", count: 2 });
		engine.compute({
			label: "aot",
			resources: { value },
			compute: { workgroupSize: 64, code: "" },
		});

		const json = JSON.parse(engine.serialize(engine.link()));
		expect(json.buffers[0].label).toBe("state");
	});
});

describe("Sandblaster.fromArtifact", () => {
	function buildArtifact() {
		const $ = scope({ ...wgsl.import(), Value: { n: "u32" } });
		const engine = Sandblaster.create($);
		const value = engine.buffer(engine.type("Value"), { label: "state", count: 4 });
		engine.compute({
			label: "aot",
			resources: { value },
			compute: {
				workgroupSize: 64,
				constants: { SCALE: 2 },
				code: "value[0].n = value[0].n + 1u;",
			},
		});
		return JSON.parse(engine.serialize(engine.link()));
	}

	test("compiles and dispatches without any runtime scope", async () => {
		const artifact = buildArtifact();
		const engine = Sandblaster.fromArtifact(artifact, { codec: "interpreted" });

		// No scope was constructed: the schema-facing entry points are refused
		// rather than silently returning something unusable.
		expect(engine.scope).toBeUndefined();
		expect(() => engine.type("Value" as never)).toThrow(/owns no ArkType scope/);
		expect(() => engine.link()).toThrow(/owns no ArkType scope/);

		const { device, log } = createFakeDevice();
		const result = await engine.compile({ device });
		expect(result.status).toBe("ok");
		expect(result.total).toBe(1);

		const program = engine.computeProgram("aot");
		const state = engine.resource("state");
		expect(state.compiledInfo.count).toBe(4);
		expect(program.source).toContain("@compute");
		// Pipeline state survived serialization, descriptors did not.
		expect(log.pipelines[0]?.compute.constants).toEqual({ SCALE: 2 });
		expect(program.descriptor).toBeUndefined();
		expect(state.type).toBeUndefined();

		engine.computePass((pass) => pass.run(program, { items: 128 }));
		expect(log.dispatches).toEqual([[2, 1, 1]]);
	});

	test("takes runtime-only buffer fields the artifact cannot carry", async () => {
		const artifact = buildArtifact();
		const engine = Sandblaster.fromArtifact(artifact, {
			codec: "interpreted",
			buffers: {
				state: {
					readback: true,
					value: [{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }],
				},
			},
		});

		const { device, log } = createFakeDevice();
		await engine.compile({ device });

		const state = engine.resource("state");
		// readback: true is what adds COPY_SRC, so it must reach the descriptor.
		expect(state.compiledInfo.usage & GPU_BUFFER_USAGE.COPY_SRC).toBeTruthy();
		expect(log.buffers[0]!.label).toBe("state");

		// The initial value went through the artifact's own layout plan: four
		// u32 records, encoded without any runtime schema.
		const upload = log.writes.find((write) => write.buffer === state.gpu)!;
		expect(upload.offset).toBe(0);
		expect([...new Uint32Array(upload.bytes.buffer)]).toEqual([1, 2, 3, 4]);
	});

	test("resolves buffer options by resource id as well as by label", async () => {
		const engine = Sandblaster.fromArtifact(buildArtifact(), {
			codec: "interpreted",
			buffers: { "0": { readback: true } },
		});
		const { device } = createFakeDevice();
		await engine.compile({ device });
		expect(engine.resource(0).descriptor.readback).toBe(true);
	});

	test("rejects buffer options that match nothing", () => {
		expect(() => Sandblaster.fromArtifact(buildArtifact(), {
			buffers: { staet: { readback: true } },
		})).toThrow(/matches no artifact buffer label or resource id/);
	});

	test("rejects the same buffer addressed twice", () => {
		expect(() => Sandblaster.fromArtifact(buildArtifact(), {
			buffers: { state: { readback: true }, "0": { readback: true } },
		})).toThrow(/given twice/);
	});

	test("refuses to add definitions to an artifact-backed engine", () => {
		const engine = Sandblaster.fromArtifact(buildArtifact());
		expect(() => engine.compute({ compute: { workgroupSize: 1, code: "" } }))
			.toThrow(/owns no ArkType scope/);
		expect(() => engine.deserialize(buildArtifact()))
			.toThrow(/already carries a linked artifact/);
	});

	test("re-serializes to the artifact it was built from", () => {
		const artifact = buildArtifact();
		const engine = Sandblaster.fromArtifact(artifact);
		expect(JSON.parse(engine.serialize())).toEqual(artifact);
	});

	test("uses a build-time generated codec instead of deriving one", async () => {
		const artifact = buildArtifact();
		// Stands in for a module emitted by exportPlan(plan, "ts:codec"): plain
		// functions over a DataView, with no schema and no plan behind them.
		let serialized = 0;
		const engine = Sandblaster.fromArtifact(artifact, {
			codecs: {
				Value: {
					serialize(value: { n: number }, view, offset) {
						serialized++;
						view.setUint32(offset, value.n * 10, true);
					},
					deserialize(view, offset) {
						return { n: view.getUint32(offset, true) };
					},
				},
			},
			buffers: { state: { value: [{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }] } },
		});

		const { device, log } = createFakeDevice();
		await engine.compile({ device });

		expect(serialized).toBe(4);
		const upload = log.writes.find(
			(write) => write.buffer === engine.resource("state").gpu,
		)!;
		// x10 proves the supplied codec ran, not one derived from the plan.
		expect([...new Uint32Array(upload.bytes.buffer)]).toEqual([10, 20, 30, 40]);
	});

	test("reports a schema type that has neither a generated nor a derivable codec", async () => {
		const artifact = buildArtifact();
		artifact.buffers[0].typeName = "Absent";
		const engine = Sandblaster.fromArtifact(artifact);
		const { device } = createFakeDevice();
		await expect(engine.compile({ device })).rejects.toThrow(/Missing TypePlan for 'Absent'/);
	});

	test("rejects a malformed artifact", () => {
		expect(() => Sandblaster.fromArtifact({
			format: "sandblaster",
			version: 2,
			buffers: [],
			programs: [],
		})).toThrow(/Unsupported Sandblaster artifact version/);
	});

	test("accepts the serialized string directly", async () => {
		const engine = Sandblaster.fromArtifact(
			JSON.stringify(buildArtifact()),
			{ codec: "interpreted" },
		);
		const { device } = createFakeDevice();
		expect((await engine.compile({ device })).status).toBe("ok");
	});
});

describe("Sandblaster artifact validation", () => {
	test("rejects unsupported artifact versions", () => {
		const runtime = defineEngine();
		expect(() => runtime.engine.deserialize({
			format: "sandblaster",
			version: 2,
			buffers: [],
			programs: [],
		})).toThrow(/Unsupported Sandblaster artifact version/);
	});
});
