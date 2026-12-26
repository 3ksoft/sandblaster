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
		expect(setPos).toContain("bodies[i][0u] = bitcast<u32>(v.x);");
		expect(setPos).toContain("bodies[i][1u] = bitcast<u32>(v.y);");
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
		const { source } = link([
			...fields.map((f) => `_ = bodies_${f}(0u);`),
			"bodies[0u] = pack_body(unpack_body(bodies[0u]));",
		].join("\n"));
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
		expect(source).toMatch(/fn bodies_params_dt\(i: u32\) -> f32 \{\n\treturn bitcast<f32>\(bodies\[i\]\[5u\]\);/);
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

/** Source of a program with one buffer of `Case`, called `data`. */
function linkCase(
	types: Record<string, unknown>,
	code: string,
	options: { count?: number; readOnly?: boolean; representation?: "packed" | "native" } = {},
): string {
	const engine = Sandblaster.create(scope({ ...wgsl.import(), ...types } as any) as any) as any;
	const data = engine.buffer(engine.type("Case"), {
		representation: options.representation ?? "packed",
		...(options.count ? { count: options.count } : {}),
	});
	const compute = engine.compute({
		label: "case",
		resources: { data: options.readOnly ? { resource: data, buffer: { type: "read-only-storage" } } : data },
		compute: { params: engine.type({ id: "global_invocation_id" }), workgroupSize: 1, code },
	});
	engine.link();
	return compute.source;
}

/** Body of a generated function. */
const bodyOf = (source: string, name: string): string => {
	const start = source.indexOf(`fn ${name}(`);
	return start < 0 ? "" : source.slice(start, source.indexOf("\n}", start));
};

describe("Sandblaster accessors of array elements", () => {
	const types = {
		Shape: { pos: "vec2f", radius: "f32", tags: "u32[] == 6" },
		Row: "f32[] == 5",
		Case: { head: "u32", shapes: "Shape[] == 16", rows: "Row[] == 2", tail: "f32" },
	};

	test("an array takes an index and gives one element or one of its fields", () => {
		const source = linkCase(types, "data_set_shapes_radius(id.x, data_shapes_radius(id.x) + data_shapes_pos(1u).x); let s = data_shapes(id.x);");
		expect(source).toContain("fn data_shapes(i: u32) -> Shape");
		expect(source).toContain("fn data_shapes_pos(i: u32) -> vec2<f32>");
		expect(source).toContain("fn data_set_shapes_radius(i: u32, v: f32)");
		// Whole records of 40 bytes, from byte 8 on (vec2f aligns them to 8).
		expect(bodyOf(source, "data_shapes_radius")).toContain("bitcast<f32>(data[4u + (i * 10u)])");
	});

	test("no accessor takes or returns a whole array", () => {
		const accessors = linkCase(types, "_ = data_shapes(0u); _ = data_shapes_tags(0u, 1u); _ = data_rows(0u, 1u);")
			.match(/^fn data_.*$/gm)!;
		expect(accessors).toEqual([
			"fn data_shapes(i: u32) -> Shape {",
			"fn data_shapes_tags(i: u32, j: u32) -> u32 {",
			"fn data_rows(i: u32, j: u32) -> f32 {",
		]);
	});

	test("a union inside a struct has its tag and the fields of its variants", () => {
		const union = {
			Wind: { kind: "'wind'", speed: "f32", at: "vec2f" },
			Pull: { kind: "'pull'", n: "u32" },
			Zone: "Pull | Wind",
			Case: { head: "u32", zones: "Zone[] == 8", one: "Zone", one_tag: "u32" },
		};
		const source = linkCase(union, `
			if (data_zones_tag(id.x) == ZoneTag_Wind) { data_set_zones_wind_speed(id.x, data_zones_wind_at(id.x).y); }
			_ = data_one_tag(); _ = data_one_pull_n();`);
		// Reading the tag must not copy the zone.
		expect(bodyOf(source, "data_zones_tag")).toMatch(/\{\n\treturn extractBits\(data\[[^;]*\], 0u, 8u\);$/);
		expect(source).toContain("fn data_zones_wind_at(i: u32) -> vec2<f32>");
		expect(source).toContain("fn data_set_zones_wind_speed(i: u32, v: f32)");
		expect(source).toContain("fn data_one_pull_n() -> u32");
		// The field `one_tag` wins over the tag of `one`.
		expect(source.match(/fn data_one_tag\(/g)).toHaveLength(1);
		expect(bodyOf(source, "data_one_tag")).toContain("bitcast<u32>(");
	});

	test("a whole element is read without a loop", () => {
		const source = linkCase(types, "let s = data_shapes(id.x);");
		const body = bodyOf(source, "data_shapes");
		expect(body).toContain("return unpack_words_to_shape(array<u32, 10>(data[2u + (i * 10u)], data[3u + (i * 10u)], ");
		expect(body).not.toContain("for (");
	});

	test("the index of the buffer comes first", () => {
		const source = linkCase(types, "data_set_shapes_tags(id.x, 2u, 3u, 7u);", { count: 4 });
		expect(source).toContain("fn data_set_shapes_tags(i: u32, j: u32, k: u32, v: u32)");
		expect(bodyOf(source, "data_set_shapes_tags")).toContain("data[i][5u + (j * 10u) + k] = ");
	});
});

describe("Sandblaster packed buffers with atomics", () => {
	const types = {
		Pair: { x: "au32", y: "ai32" },
		Hit: { at: "vec2f", mass: "f32" },
		Case: { deltas: "Pair[] == 100", next: "u32[] == 10", hits: "Hit[] == 4", total: "au32" },
	};

	test("are bound as flat atomic words", () => {
		// 200 + 10 + 4 * 4 (vec2f aligns a Hit to 8 bytes) + 1, padded to 8 bytes.
		expect(linkCase(types, "")).toContain("var<storage, read_write> data: array<atomic<u32>, 228>;");
		expect(linkCase(types, "", { count: 3 })).toContain("var<storage, read_write> data: array<array<atomic<u32>, 228>>;");
	});

	test("atomic fields load, store and take part in atomic operations", () => {
		const source = linkCase(types, `
			data_set_deltas_x(id.x, data_deltas_x(id.x));
			let old = data_deltas_x_add(id.x, 2u);
			data_total_max(old);
			data_deltas_y_exchange(id.x, -1);`);
		expect(bodyOf(source, "data_deltas_x")).toContain("return bitcast<u32>(atomicLoad(&data[(i * 2u)]));");
		expect(bodyOf(source, "data_set_deltas_x")).toContain("atomicStore(&data[(i * 2u)], bitcast<u32>(v));");
		expect(bodyOf(source, "data_deltas_x_add")).toContain("return atomicAdd(&data[(i * 2u)], v);");
		expect(source).toContain("fn data_total_max(v: u32) -> u32");
		expect(bodyOf(source, "data_deltas_y_exchange"))
			.toContain("return bitcast<i32>(atomicExchange(&data[1u + (i * 2u)], bitcast<u32>(v)));");
	});

	test("signed numbers have no min and max: the words are unsigned", () => {
		const source = linkCase(types, "data_deltas_y_max(id.x, 1); data_deltas_y_add(id.x, 1);");
		expect(source).not.toContain("fn data_deltas_y_max(");
		expect(source).toContain("fn data_deltas_y_add(i: u32, v: i32) -> i32");
	});

	test("plain fields go through atomicLoad and atomicStore too", () => {
		const source = linkCase(types, "data_set_next(id.x, data_next(id.x)); data_set_hits(id.x, data_hits(1u)); data_set_hits_mass(0u, 1.0);");
		expect(bodyOf(source, "data_next")).toContain("atomicLoad(&data[200u + i])");
		expect(bodyOf(source, "data_set_next")).toContain("atomicStore(&data[200u + i], bitcast<u32>(v));");
		expect(source).toContain("fn data_hits(i: u32) -> Hit");
		expect(bodyOf(source, "data_set_hits_mass")).toContain("atomicStore(&data[212u + (i * 4u)], bitcast<u32>(v));");
		// A plain access to an atomic word doesn't compile.
		for (const line of source.split("\n").filter((line) => /\bdata\[/.test(line))) {
			expect(line).toMatch(/atomic(Load|Store)\(&data\[/);
		}
	});

	test("a struct with atomics has no accessor of its own, only its fields do", () => {
		expect(linkCase(types, "_ = data_deltas(0u);")).not.toContain("fn data_deltas(");
	});

	test("_word gives the index for a pointer, without the index of the buffer", () => {
		const code = "atomicCompareExchangeWeak(&data[id.x][data_deltas_y_word(3u)], 0u, 1u);";
		expect(bodyOf(linkCase(types, code, { count: 2 }), "data_deltas_y_word"))
			.toBe("fn data_deltas_y_word(j: u32) -> u32 {\n\treturn 1u + (j * 2u);");
	});

	test("a field wins over an atomic operation of the same name", () => {
		const source = linkCase({ Case: { temp: "au32", temp_max: "au32" } }, "_ = data_temp_max(); data_temp_min(1u);");
		expect(source.match(/fn data_temp_max\(.*/g)).toEqual(["fn data_temp_max() -> u32 {"]);
		expect(source).toContain("fn data_temp_min(v: u32) -> u32");
	});

	test("a read-only binding is plain words with getters only", () => {
		const source = linkCase(types, "_ = data_deltas_x(0u); data_deltas_x_add(0u, 1u); _ = data_next(0u);", { readOnly: true });
		expect(source).toContain("var<storage, read> data: array<u32, 228>;");
		expect(source).toContain("fn data_deltas_x(i: u32) -> u32");
		expect(source).not.toContain("fn data_deltas_x_add(");
		expect(source).not.toContain("atomicLoad");
	});

	test("a narrow field of a union variant can be read but not written", () => {
		const union = {
			Wind: { kind: "'wind'", speed: "f32", level: "u8" },
			Pull: { kind: "'pull'", n: "u32" },
			Zone: "Pull | Wind",
			Case: { n: "au32", zones: "Zone[] == 4" },
		};
		const source = linkCase(union, "data_set_zones_wind_speed(1u, 2.0); data_set_zones_wind_level(1u, data_zones_wind_level(0u));");
		expect(source).toContain("fn data_set_zones_wind_speed(i: u32, v: f32)");
		expect(source).toContain("fn data_zones_wind_level(i: u32) -> u32");
		expect(source).not.toContain("fn data_set_zones_wind_level(");
	});

	test("a value narrower than a word is refused where it could be written", () => {
		const narrow = { Mark: { a: "u16", b: "u16" }, Case: { n: "au32", marks: "Mark[] == 4" } };
		expect(() => linkCase(narrow, "")).toThrow("Case.marks[].a is narrower than a word");
		expect(linkCase(narrow, "_ = data_marks_b(1u);", { readOnly: true })).toContain("fn data_marks_b(i: u32) -> u32");
	});
});

describe("Sandblaster native buffers WGSL can't lay out like the plan", () => {
	const refuse = (types: Record<string, unknown>) =>
		expect(() => linkCase(types, "", { representation: "native" }));

	test("are refused with the first field that would move", () => {
		refuse({ Case: { a: "u8", b: "u8", tail: "u32" } }).toThrow("Case.b is at byte 1, WGSL would put it at byte 4");
		refuse({ Case: { bytes: "u8[] == 8" } }).toThrow("an element of Case.bytes takes 1 B, WGSL would give it 4 B");
		refuse({ In: { a: "u16", b: "u16" }, Case: { list: "In[] == 2" } }).toThrow("an element of Case.list takes 4 B, WGSL would give it 8 B");
		refuse({ Case: { a: "i8", tail: "u32" } }).toThrow("Case.a is a signed 8-bit number");
		refuse({ Case: { a: "u8" } }).toThrow("Case takes 1 B in the plan, WGSL would give it 4 B");
		refuse({ Case: { a: "u16" } }).toThrow("Case takes 2 B in the plan, WGSL would give it 4 B");
	});

	test("a narrow unsigned field with a word to itself is fine", () => {
		const types = { Mode: "'red' | 'green'", Case: { mode: "Mode", tail: "u32", v: "vec3f", w: "f32" } };
		expect(linkCase(types, "", { representation: "native" })).toContain("data: Case;");
	});
});

describe("Sandblaster field accessors on native bindings", () => {
	const native = (codecs: boolean) => {
		const engine = Sandblaster.create($());
		const joints = engine.buffer(engine.type("Joint"), { representation: "native", count: 8 });
		const bodies = engine.buffer(engine.type("Inner"), { representation: "native", count: 8 });
		const compute = engine.compute({
			resources: { joints, bodies },
			...(codecs ? { codecs: [engine.type("Joint")] } : {}),
			compute: { workgroupSize: 1, code: "_ = joints_rope_lambda(0u); _ = joints_spring_at(0u); _ = bodies_dt(0u);" },
		});
		engine.link();
		return compute.source;
	};

	test("a union keeps its words in native representation too, a struct does not", () => {
		const source = native(true);
		expect(source).toContain("fn joints_rope_lambda(i: u32) -> f32");
		expect(source).toContain("fn joints_spring_at(i: u32) -> Inner");
		expect(source).not.toContain("fn bodies_dt(");
	});

	test("without codec helpers a native union keeps only accessors that need no pack/unpack", () => {
		const source = native(false);
		expect(source).toContain("fn joints_rope_lambda(i: u32) -> f32");
		// Pole-struct woła unpack_words_to_inner, którego bez `codecs` nie ma w źródle.
		expect(source).not.toContain("fn joints_spring_at(");
	});
});
