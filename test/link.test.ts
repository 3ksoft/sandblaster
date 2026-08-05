import { describe, expect, test } from "bun:test";
import { scope } from "arktype";
import { parseComputeShader, Sandblaster, sandblaster } from "../src";
import { createFakeDevice } from "./fakeDevice";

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

	test("places shared WGSL includes before the generated entry point", () => {
		const $ = scope({
			...sandblaster.import(),
			Result: { value: "u32" },
		});
		const engine = Sandblaster.create($);
		const result = engine.buffer(engine.type("Result"));
		const compute = engine.compute({
			resources: { result },
			includes: ["const SCALE: u32 = 2u;", "fn scaled(v: u32) -> u32 { return v * SCALE; }"],
			compute: {
				workgroupSize: 1,
				code: "result.value = scaled(1u);",
			},
		});

		engine.link();
		expect(compute.source.indexOf("const SCALE")).toBeLessThan(compute.source.indexOf("@compute"));
		expect(compute.source).toContain("fn scaled(v: u32)");
	});

	test("links uniform buffer uses when explicitly requested", async () => {
		const $ = scope({
			...sandblaster.import(),
			Params: { scale: "f32", bias: "f32" },
		});
		const engine = Sandblaster.create($);
		const params = engine.buffer(engine.type("Params"));
		const compute = engine.compute({
			label: "uniform-test",
			resources: {
				params: { resource: params, buffer: { type: "uniform" } },
			},
			compute: {
				workgroupSize: 1,
				code: "let v = params.scale;",
			},
		});

		const linked = engine.link().programs[0]!;
		expect(linked.manifest.bindings[0]!.buffer.type).toBe("uniform");
		expect(compute.source).toContain("var<uniform> params: Params;");

		// Uniform usage propagates to the buffer and bind group layout.
		const { device, log } = createFakeDevice();
		await engine.compile({ device });
		expect(engine.state).toBe("ready");
		const group0 = log.bindGroupLayouts.find(
			(layout) => layout.label?.endsWith("-group-0"),
		);
		expect(group0?.entries[0]?.buffer?.type).toBe("uniform");
	});

	test("adapts a complete legacy compute shader", () => {
		const parsed = parseComputeShader(`
fn helper(v: u32) -> u32 { return v + 1u; }
@compute @workgroup_size(64)
fn integrate(@builtin(global_invocation_id) id: vec3<u32>) {
	if (id.x > 0u) { let value = helper(id.x); }
}`);
		expect(parsed.entryPoint).toBe("integrate");
		expect(parsed.workgroupSize).toEqual([64, 1, 1]);
		expect(parsed.include).toContain("fn helper");
		expect(parsed.code).toContain("if (id.x > 0u)");
	});
});
