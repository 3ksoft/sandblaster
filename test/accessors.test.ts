import { describe, expect, test } from "bun:test";
import { scope } from "@schema-pop/schema";
import { Sandblaster } from "../src";
import { createFakeDevice } from "./fakeDevice";
import { wgsl } from "@schema-pop/schema";

const $ = () =>
	scope({
		...wgsl.import(),
		Inner: { dt: "f32", n: "u32" },
		Body: {
			pos: "vec2f",
			mass: "f32",
			tint: "u8",
			level: "u8",
			awake: "boolean",
			params: "Inner",
		},
		Rope: { kind: "'rope'", a: "u32", lambda: "f32" },
		Spring: { kind: "'spring'", b: "u32", rest: "f32", stiff: "u8", at: "Inner" },
		none: { kind: "'none'" },
		Joint: "none | Rope | Spring",
	});

function link(code: string, readOnly = false) {
	const engine = Sandblaster.create($());
	const bodies = engine.buffer(engine.type("Body"), { representation: "packed", count: 8 });
	const joints = engine.buffer(engine.type("Joint"), { representation: "packed", count: 8 });
	const one = engine.buffer(engine.type("Body"), { representation: "packed" });
	const compute = engine.compute({
		label: "accessors",
		resources: {
			bodies: readOnly ? { resource: bodies, buffer: { type: "read-only-storage" } } : bodies,
			joints,
			one,
		},
		compute: { params: engine.type({ id: "global_invocation_id" }), workgroupSize: 1, code },
	});
	engine.link();
	return { engine, source: compute.source };
}

describe("Sandblaster field accessors", () => {
	test("emits only the accessors the program calls", () => {
		const { source } = link("let p = bodies_pos(id.x); bodies_set_pos(id.x, p * 2.0);");
		expect(source).toContain("fn bodies_pos(i: u32) -> vec2<f32>");
		expect(source).toContain("fn bodies_set_pos(i: u32, v: vec2<f32>)");
		expect(source).not.toContain("fn bodies_mass(");
		expect(source).not.toContain("fn joints_tag(");
		// Bez wywołań nic nie dochodzi — źródło jak przed akcesorami.
		expect(link("").source).not.toMatch(/fn (bodies|joints|one)_/);
	});

	test("writes only the field's own words", () => {
		const { source } = link("bodies_set_pos(id.x, vec2f(1.0)); bodies_set_mass(id.x, 2.0);");
		const setPos = source.slice(source.indexOf("fn bodies_set_pos("), source.indexOf("}", source.indexOf("fn bodies_set_pos(")));
		expect(setPos).toContain("bodies[i][0u + 0u] = bitcast<u32>(v.x);");
		expect(setPos).toContain("bodies[i][0u + 1u] = bitcast<u32>(v.y);");
		expect(setPos).not.toContain("pack_body");
		expect(source).toContain("bodies[i][2u] = bitcast<u32>(v);");
	});

	test("bit fields read and write one word through extractBits / insertBits", () => {
		const { source } = link("let t = bodies_level(id.x); bodies_set_level(id.x, t + 1u);");
		expect(source).toMatch(/fn bodies_level\(i: u32\) -> u32 \{\n\treturn u32\(extractBits\(bodies\[i\]\[3u\], 8u, 8u\)\);/);
		expect(source).toContain("bodies[i][3u] = insertBits(bodies[i][3u], u32(v), 8u, 8u);");
	});

	test("matches the word and bit positions of the generated pack helper", () => {
		const fields = ["pos", "mass", "tint", "level", "awake"];
		const { source } = link(fields.map((f) => `_ = bodies_${f}(0u);`).join("\n"));
		const pack = source.slice(source.indexOf("fn pack_body_to_words("), source.indexOf("fn pack_body("));
		for (const field of fields) {
			const helper = pack.match(new RegExp(`out\\[(\\d+)u[^\\]]*\\] = (?:insertBits\\(out\\[\\d+u\\], u32\\(unpacked\\.${field}\\), (\\d+)u, (\\d+)u\\)|bitcast<u32>\\(unpacked\\.${field}[.;)])`));
			expect(helper, field).not.toBeNull();
			const getter = source.slice(source.indexOf(`fn bodies_${field}(`));
			const word = getter.match(/bodies\[i\]\[(\d+)u/)!;
			expect(word[1], field).toBe(helper![1]!);
			if (helper![2] !== undefined) {
				expect(getter).toContain(`, ${helper![2]}u, ${helper![3]}u)`);
			}
		}
	});

	test("nested structs get per-field accessors at their absolute word", () => {
		const { source } = link("let dt = bodies_params_dt(id.x); one_set_params_n(5u);");
		expect(source).toMatch(/fn bodies_params_dt\(i: u32\) -> f32 \{\n\tvar out: f32;\n\tout = bitcast<f32>\(bodies\[i\]\[5u\]\);/);
		// Binding bez tablicy: akcesor bez indeksu.
		expect(source).toContain("fn one_set_params_n(v: u32) {\n\tone[6u] = bitcast<u32>(v);");
	});

	test("unions get a tag getter and per-variant field accessors", () => {
		const { source } = link(
			"if (joints_tag(id.x) == 1u) { joints_set_rope_lambda(id.x, joints_rope_lambda(id.x) + 1.0); }\n_ = joints_spring_stiff(id.x);",
		);
		expect(source).toContain("fn joints_tag(i: u32) -> u32");
		expect(source).toContain("fn joints_rope_lambda(i: u32) -> f32");
		expect(source).toContain("fn joints_set_rope_lambda(i: u32, v: f32)");
		expect(source).toContain("fn joints_spring_stiff(i: u32) -> u32");
		expect(source).not.toContain("fn joints_spring_rest(");
	});

	test("read-only bindings get getters but no setters", () => {
		const { source } = link("let p = bodies_pos(id.x); bodies_set_pos(id.x, p);", true);
		expect(source).toContain("fn bodies_pos(");
		expect(source).not.toContain("fn bodies_set_pos(");
	});

	test("a user function with the same name wins", () => {
		const { source } = link("_ = bodies_mass(0u);\n}\nfn bodies_mass(i: u32) -> f32 { return 1.0;");
		expect(source.match(/fn bodies_mass\(/g)).toHaveLength(1);
	});

	test("programs calling accessors still compile", async () => {
		const { engine } = link("bodies_set_pos(id.x, bodies_pos(id.x) + vec2f(joints_rope_lambda(id.x)));");
		const { device } = createFakeDevice();
		await engine.compile({ device });
		expect(engine.state).toBe("ready");
	});
});

describe("Sandblaster field accessors on native bindings", () => {
	const native = (codecs: boolean) => {
		const engine = Sandblaster.create($());
		const joints = engine.buffer(engine.type("Joint"), { representation: "native", count: 8 });
		const bodies = engine.buffer(engine.type("Body"), { representation: "native", count: 8 });
		const compute = engine.compute({
			resources: { joints, bodies },
			...(codecs ? { codecs: [engine.type("Joint")] } : {}),
			compute: { workgroupSize: 1, code: "_ = joints_rope_lambda(0u); _ = joints_spring_at(0u); _ = bodies_mass(0u);" },
		});
		engine.link();
		return compute.source;
	};

	test("a union keeps its words in native representation too, a struct does not", () => {
		const source = native(true);
		expect(source).toContain("fn joints_rope_lambda(i: u32) -> f32");
		expect(source).toContain("fn joints_spring_at(i: u32) -> Inner");
		expect(source).not.toContain("fn bodies_mass(");
	});

	test("without codec helpers a native union keeps only accessors that need no pack/unpack", () => {
		const source = native(false);
		expect(source).toContain("fn joints_rope_lambda(i: u32) -> f32");
		// Pole-struct woła unpack_words_to_inner, którego bez `codecs` nie ma w źródle.
		expect(source).not.toContain("fn joints_spring_at(");
	});
});
