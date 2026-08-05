import { describe, expect, test } from "bun:test";
import { scope } from "arktype";
import { Sandblaster, sandblaster } from "../src";
import { createFakeDevice } from "./fakeDevice";

describe("Sandblaster compile lifecycle", () => {
	test("supports the strict-CSP interpreted runtime codec", async () => {
		const $ = scope({
			...sandblaster.import(),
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
			...sandblaster.import(),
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
});
