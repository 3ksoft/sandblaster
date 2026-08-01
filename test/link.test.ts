import { describe, expect, test } from "bun:test";
import { scope } from "arktype";
import { Sandblaster, sandblaster } from "../src";

describe("Sandblaster linker", () => {
	test("resolves engine.type(name) through the owning scope", () => {
		const $ = scope({
			...sandblaster.import(),
			Result: { sumFixed: "au32 = 0" },
		});
		const engine = Sandblaster.create($);
		const result = engine.buffer(engine.type("Result"));
		engine.compute({
			resources: { result },
			compute: { workgroupSize: 1, code: "" },
		});

		expect(engine.link().programs[0]!.manifest.typeRoots).toEqual(["Result"]);
	});

	test("exports only resource roots and assigns stable bindings per group", () => {
		const $ = scope({
			...sandblaster.import(),
			Result: { sumFixed: "au32 = 0" },
			Other: { something: "Result" },
		});
		const engine = Sandblaster.create($);
		const Result = engine.type("Result");
		const Invocation = engine.type({ id: "global_invocation_id" });
		const first = engine.buffer(Result, { value: { sumFixed: 0 } });
		const second = engine.buffer(Result, { value: { sumFixed: 0 } });
		const compute = engine.compute({
			label: "test-compute",
			resources: {
				first: { resource: first, group: 2 },
				second: { resource: second, group: 2 },
			},
			compute: {
				params: Invocation,
				workgroupSize: 64,
				code: "atomicAdd(&first.sumFixed, id.x);",
			},
		});

		const linked = engine.link();
		const program = linked.programs[0]!;
		expect(engine.state).toBe("defining");
		expect(program.manifest.bindings.map(({ group, binding }) => [group, binding]))
			.toEqual([[2, 0], [2, 1]]);
		expect(program.manifest.typeRoots).toEqual(["Result"]);
		expect(program.source).toContain("struct Result");
		expect(program.source).not.toContain("struct Other");
		expect(program.source).toContain("@group(2) @binding(0)");
		expect(program.source).toContain("@builtin(global_invocation_id) id: vec3u");
		expect(program.source).toContain("@workgroup_size(64, 1, 1)");
		expect(compute.source).toBe(program.source);
	});

	test("rejects non-builtin compute params during linking", () => {
		const $ = scope({
			...sandblaster.import(),
			Result: { value: "u32" },
		});
		const engine = Sandblaster.create($);
		const Result = engine.type("Result");
		const params = engine.type({ value: "f32" });
		const result = engine.buffer(Result);
		engine.compute({
			resources: { result },
			compute: {
				params,
				workgroupSize: 1,
				code: "",
			},
		});
		expect(() => engine.link()).toThrow("missing shader builtin metadata");
	});
});
