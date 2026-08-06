import { describe, expect, test } from "bun:test";
import { scope } from "arktype";
import { Sandblaster } from "../src";
import { createFakeDevice } from "./fakeDevice";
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
		(runtime.compute.descriptor.compute as any).constants = { SCALE: 999 };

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
