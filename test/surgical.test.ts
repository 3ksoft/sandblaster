import { describe, expect, test } from "bun:test";
import { scope } from "@schema-pop/schema";
import { fromModule } from "@schema-pop/core";
import { Sandblaster } from "../src";
import { createFakeDevice } from "./fakeDevice";
import { wgsl } from "@schema-pop/schema";

// Shader-IO location keywords are test-local vocabulary since src/scope.ts was
// dropped: a WGSL value type decorated with an @location(0) attribute.
const location0_vec4f = wgsl.type("vec4f").configure({
	description: "@location(0)",
	category: "shader-type:vec4f",
});

describe("Sandblaster surgical scopes", () => {
	test("isolates shader types from rich app types that break full-vocabulary analysis", () => {
		const $ = scope({
			...wgsl.import(),
			Vec3: { x: "f32", y: "f32", z: "f32" },
			Particle: { pos: "Vec3", vel: "Vec3", mass: "f32" },
			// Rich types (maps) fail binary analysis; they must never reach
			// the surgical scope of a shader that does not use them.
			UiState: { kv: "Record<string, number>", name: "string" },
		});
		const engine = Sandblaster.create($);
		const particle = engine.buffer(engine.type("Particle"));
		const compute = engine.compute({
			label: "surgical",
			resources: { particle },
			compute: { workgroupSize: 1, code: "" },
		});

		engine.link();
		const source = compute.source;
		expect(source).toContain("struct Vec3");
		expect(source).toContain("struct Particle");
		expect(source).toContain("pos: Vec3");
		expect(source).toContain("vel: Vec3");
		expect(source).not.toContain("UiState");
		expect(source).not.toContain("Record");
	});

	test("declares packed resources as codec words and native resources as structs", () => {
		const $ = scope({
			...wgsl.import(),
			Vec3: { x: "f32", y: "f32", z: "f32" },
			Particle: { pos: "Vec3", mass: "f32" },
		});
		const engine = Sandblaster.create($);
		const native = engine.buffer(engine.type("Particle"), { representation: "native" });
		const packed = engine.buffer(engine.type("Particle"), { representation: "packed" });
		const compute = engine.compute({
			label: "mixed",
			resources: { native, packed },
			compute: { workgroupSize: 1, code: "packed = pack_particle(unpack_particle(packed));" },
		});

		engine.link();
		const source = compute.source;
		// Native use binds the schema struct directly.
		expect(source).toContain("var<storage, read_write> native: Particle;");
		// Packed use binds raw codec words.
		expect(source).toMatch(/var<storage, read_write> packed: array<u32, \d+>;/);
		// Bitpacked pack/unpack helpers are generated for the packed plan.
		expect(source).toContain("fn pack_particle_to_words(");
		expect(source).toContain("fn unpack_words_to_particle(");

		const manifest = compute.manifest;
		const bindings = [...manifest.bindings];
		expect(bindings.find((b) => b.name === "native")!.representation).toBe("native");
		expect(bindings.find((b) => b.name === "packed")!.representation).toBe("packed");
		expect(manifest.typeRoots).toEqual(["Particle"]);
	});

	test("links a render shader whose scope also holds rich types", () => {
	const $ = scope({
		...wgsl.import(),
		location0_vec4f,
		Data: { value: "u32" },
		UiState: { kv: "Record<string, number>" },
	});
	const engine = Sandblaster.create($);
	const data = engine.buffer(engine.type("Data"), { representation: "native" });
	const vertexParams = engine.type({ vertexIndex: "vertex_index" });
	const vertexReturns = engine.type({ position: "builtin_position" });
	const fragmentReturns = engine.type({ color: "location0_vec4f" });
		const render = engine.render({
			label: "surgical-render",
			resources: { data: { resource: data, buffer: { type: "read-only-storage" } } },
			vertex: {
				params: vertexParams,
				returns: vertexReturns,
				code: "out.position = vec4f(0.0, 0.0, 0.0, 1.0);",
			},
			fragment: {
				returns: fragmentReturns,
				code: "out.color = vec4f(1.0);",
				targets: [{ format: "bgra8unorm" }],
			},
		});

		engine.link();
		expect(render.source).toContain("var<storage, read> data: Data;");
		expect(render.source).toContain("@vertex");
		expect(render.source).toContain("@fragment");
		expect(render.source).not.toContain("UiState");
	});

	test("links anonymous array buffers without any named scope type", () => {
		const $ = scope({
			...wgsl.import(),
		});
		const engine = Sandblaster.create($);
		const tokens = engine.buffer(engine.type("u32[] == 1024"), {
			representation: "native",
		});
		const arena = engine.buffer(engine.type("f32[] == 256"));
		const compute = engine.compute({
			label: "anonymous-arrays",
			resources: { tokens, arena },
			compute: { workgroupSize: 1, code: "" },
		});

		engine.link();
		const source = compute.source;
		// Internal keys are synthesized; no scope registration happened.
		expect(source).toContain("alias _buffer_0 = array<u32, 1024>;");
		expect(source).toContain("var<storage, read_write> tokens: _buffer_0;");
		expect(source).toContain("var<storage, read_write> arena:");
		const manifest = compute.manifest;
		expect(manifest.bindings.find((b) => b.name === "tokens")!.resourceType).toBe("_buffer_0");
		expect(manifest.bindings.find((b) => b.name === "arena")!.resourceType).toBe("_buffer_1");
	});

	test("names a buffer by the alias engine.type was given when a structural twin shares its Type", () => {
		// ArkType 3 returns the same Type instance for structurally equal aliases.
		const $ = scope({
			...wgsl.import(),
			FilmTri: { a: "u32", b: "u32", c: "u32", pad: "u32" },
			TargetTri: { a: "u32", b: "u32", c: "u32", pad: "u32" },
		});
		const engine = Sandblaster.create($);
		const film = engine.buffer(engine.type("FilmTri"));
		const target = engine.buffer(engine.type("TargetTri"));
		const compute = engine.compute({
			label: "twins",
			resources: { tris: target },
			compute: { workgroupSize: 1, code: "" },
		});
		const filmOnly = engine.compute({
			label: "film",
			resources: { film },
			compute: { workgroupSize: 1, code: "" },
		});

		engine.link();
		expect(compute.manifest.bindings[0]!.resourceType).toBe("TargetTri");
		expect(compute.source).toContain("struct TargetTri");
		expect(compute.source).toContain("var<storage, read_write> tris: TargetTri;");
		expect(filmOnly.manifest.bindings[0]!.resourceType).toBe("FilmTri");
	});

	test("links an anonymous struct buffer and preserves named references via the closure", () => {
		const $ = scope({
			...wgsl.import(),
			Vec3: { x: "f32", y: "f32", z: "f32" },
		});
		const engine = Sandblaster.create($);
		const data = engine.buffer(engine.type({ pos: "Vec3", mass: "f32" }), {
			representation: "native",
		});
		const compute = engine.compute({
			label: "anonymous-struct",
			resources: { data },
			compute: { workgroupSize: 1, code: "" },
		});

		engine.link();
		const source = compute.source;
		// Vec3 is pulled in through the instance closure, so the reference
		// stays named instead of being flattened to u32.
		expect(source).toContain("struct Vec3");
		expect(source).toContain("pos: Vec3");
		expect(compute.manifest.bindings[0]!.resourceType).toBe("_buffer_0");
	});

	test("compiles an engine mixing named and anonymous buffer types", async () => {
		const $ = scope({
			...wgsl.import(),
			Result: { sum: "f32" },
		});
		const engine = Sandblaster.create($);
		const result = engine.buffer(engine.type("Result"), { representation: "native" });
		const tokens = engine.buffer(engine.type("u32[] == 64"));
		engine.compute({
			label: "mixed-kinds",
			resources: { result, tokens },
			compute: { workgroupSize: 1, code: "" },
		});
		const { device, log } = createFakeDevice();

		await engine.compile({ device });

		expect(engine.state).toBe("ready");
		expect(result.ready).toBe(true);
		expect(tokens.ready).toBe(true);
		expect(log.buffers).toHaveLength(2);
		expect(log.shaders).toHaveLength(1);
	});

	test("defaults buffers to native; bitpacking is opt-in", () => {
		const $ = scope({
			...wgsl.import(),
			Particle: { pos: "vec3f", mass: "f32" },
		});
		const engine = Sandblaster.create($);
		const data = engine.buffer(engine.type("Particle"));
		const compute = engine.compute({
			resources: { data },
			compute: { workgroupSize: 1, code: "" },
		});

		engine.link();
		expect(data.representation).toBe("native");
		expect(compute.source).toContain("var<storage, read_write> data: Particle;");
	});

	test("compiles a packed struct with several small unsigned fields (bitOffset regression)", async () => {
		const $ = scope({
			...wgsl.import(),
			// Under autoPack these are bit-packed into 32-bit words at
			// bitOffsets 0/8/16/24, which used to fail plan validation.
			Bits: { a: "u8", b: "u8", c: "u8", d: "u8" },
		});
		const engine = Sandblaster.create($);
		const bits = engine.buffer(engine.type("Bits"), {
			representation: "packed",
			value: { a: 1, b: 2, c: 3, d: 4 },
		});
		const compute = engine.compute({
			resources: { bits },
			compute: { workgroupSize: 1, code: "bits = pack_bits(unpack_bits(bits));" },
		});

		engine.link();
		expect(bits.representation).toBe("packed");
		// The fourth u8 lands at bitOffset 24 inside the 32-bit word; the
		// generated helpers and runtime codec must both handle it. A struct
		// that fits one word is carried as a scalar u32, matching the `bits: u32`
		// resource declaration, so the helpers index no array.
		expect(compute.source).toContain("var<storage, read_write> bits: u32;");
		expect(compute.source).toContain("extractBits(raw, 24u, 8u)");
		expect(compute.source).toContain("insertBits(out, u32(unpacked.d), 24u, 8u)");

		const { device } = createFakeDevice();
		await engine.compile({ device });
		expect(engine.state).toBe("ready");
		expect(bits.ready).toBe(true);
	});

	test("prunes uncalled pack/unpack helpers from linked shader source", () => {
		const $ = scope({
			...wgsl.import(),
			Inner: { x: "f32", y: "f32" },
			Outer: { a: "Inner", b: "u32" },
		});
		const engine = Sandblaster.create($);
		const data = engine.buffer(engine.type("Outer"), { representation: "packed" });
		const unused = engine.compute({
			label: "unused",
			resources: { data },
			compute: { workgroupSize: 1, code: "_ = data_b();" },
		});
		const used = engine.compute({
			label: "used",
			resources: { data },
			compute: { workgroupSize: 1, code: "_ = data_a();" },
		});

		engine.link();
		expect(unused.source).not.toContain("fn pack_");
		expect(unused.source).not.toContain("fn unpack_");
		expect(used.source).toContain("fn unpack_words_to_inner(");
		expect(used.source).not.toContain("fn pack_inner_to_words(");
		expect(used.source).not.toContain("fn pack_outer_to_words(");
	});

	test("matches buffer and shader autoPack defaults for packed structs", () => {
		const $ = scope({
			...wgsl.import(),
			Flags: { on: "boolean", off: "boolean", a: "u4", b: "f32" },
		});
		const engine = Sandblaster.create($);
		const flags = engine.buffer(engine.type("Flags"), { representation: "packed" });
		const compute = engine.compute({
			label: "flags",
			resources: { flags },
			compute: { workgroupSize: 1, code: "_ = flags_b();" },
		});

		const linked = engine.link();
		const bufType = linked.buffers[0]!.plan.types.find((t) => t.name === "Flags")!;
		const shaderType = linked.programs[0]!.plan!.types.find((t) => t.name === "Flags")!;
		expect(bufType.paddedSize).toBe(shaderType.paddedSize);
		expect(compute.source).toContain(`var<storage, read_write> flags: array<u32, ${bufType.paddedSize / 4}>;`);
	});

	test("exposes the surgical scope on linked programs for downstream inspection", () => {
		const $ = scope({
			...wgsl.import(),
			OpParamsMode: "'none' | 'a' | 'b'",
			OpParams: {
				// Nested anonymous fixed-length array + defaulted fields, the
				// shape whose nested array shares an ArkType expression with
				// top-level anonymous buffers of different lengths.
				reserved: ["u32[] == 48", "=", () => new Array(48).fill(0)],
				inputOffset: "u32 = 0",
				mode: "OpParamsMode = 'none'",
			},
		});
		const engine = Sandblaster.create($);
		const op = engine.buffer(engine.type("OpParams"), { label: "lfm2.op" });
		const tokens = engine.buffer(engine.type("u32[] == 1152"), { label: "lfm2.tokens" });
		const compute = engine.compute({
			label: "lfm2",
			resources: { op, tokens },
			compute: { workgroupSize: 64, code: "" },
		});

		const { programs } = engine.link();
		const program = programs.find((p) => p.manifest.label === "lfm2")!;
		expect(program.kind).toBe("compute");
		expect(program.label).toBe("lfm2");
		expect(program.manifest.label).toBe(program.label);
		expect(compute.source).toContain("struct OpParams");

		// The surgical scope exposes the resolved instances for this program:
		// named structs, their closure dependencies, and anonymous buffers
		// under their synthesized keys.
		const module = program.module;
		expect(module).toHaveProperty("OpParams");
		expect(module).toHaveProperty("OpParamsMode");
		expect(Object.keys(module).some((k) => k.startsWith("_buffer_"))).toBe(true);
		for (const root of program.manifest.typeRoots) {
			expect(module).toHaveProperty(root);
		}

		// The module round-trips through schema-pop's fromModule, so the
		// extracted PopSchema is inspectable without any sandblaster changes.
		const ctx = fromModule(module as any);
		const opParams = ctx.schema.types.OpParams as {
			type: string;
			fields: Record<string, { required?: boolean }>;
		};
		expect(opParams.type).toBe("object");
		expect(opParams.fields).toHaveProperty("reserved");
		expect(opParams.fields.reserved?.required).toBe(true);
	});

	test("compiles packed and native buffers of the same type in one engine", async () => {
		const $ = scope({
			...wgsl.import(),
			Flags: { ready: "boolean", done: "boolean" },
		});
		const engine = Sandblaster.create($);
		const packed = engine.buffer(engine.type("Flags"), { representation: "packed" });
		const native = engine.buffer(engine.type("Flags"), { representation: "native" });
		engine.compute({
			resources: { packed, native },
			compute: { workgroupSize: 1, code: "" },
		});
		const { device, log } = createFakeDevice();

		await engine.compile({ device });

		expect(engine.state).toBe("ready");
		expect(packed.ready).toBe(true);
		expect(native.ready).toBe(true);
		expect(log.buffers).toHaveLength(2);
		expect(log.shaders).toHaveLength(1);
		expect(log.pipelines).toHaveLength(1);
	});

	// ArkType 3 abbreviates a long union element in an array's expression
	// ("...[] == 4") and merges union branches that differ only in a literal.
	// Both used to drop named types from the surgical scope: the array became
	// an empty anonymous struct and the merged variants lost their names.
	test("keeps named union variants reached through an array, merged branches included", () => {
		const $ = scope({
			...wgsl.import(),
			Tri: {
				a: "u32", b: "u32", c: "u32",
				stiffness: "f32", damping: "f32", restLength: "f32", lambda: "f32",
			},
			Bending: { "...": "Tri", kind: "'bending'" },
			Area: { "...": "Tri", kind: "'area'" },
			Pair: {
				a: "u32", b: "u32",
				stiffness: "f32", damping: "f32", restLength: "f32", lambda: "f32",
				kind: "'pair'",
			},
			Constraint: "Pair | Bending | Area",
			World: { constraints: "Constraint[] == 4", count: "u32" },
		});
		const engine = Sandblaster.create($);
		const world = engine.buffer(engine.type("World"));
		const compute = engine.compute({
			label: "union-array",
			resources: { world },
			compute: { workgroupSize: 1, code: "" },
		});

		engine.link();
		const source = compute.source;
		expect(source).toContain("struct Pair");
		expect(source).toContain("struct Bending");
		expect(source).toContain("struct Area");
		expect(source).toContain("ConstraintTag_Bending");
		expect(source).toContain("ConstraintTag_Area");
		expect(source).not.toContain("ConstraintVariant");
		expect(source).not.toMatch(/World_constraintsItem/);
	});
});
