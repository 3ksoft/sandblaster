/**
 * Does the generated WGSL see the same values in a buffer as the CPU codec?
 *
 * Every case goes both ways, through pack/unpack and through the field accessors. Reading and
 * writing are checked separately: a round trip through WGSL alone would hide a mistake that both
 * directions share, such as a wrong array stride.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { scope, wgsl } from "@schema-pop/schema";
import { Sandblaster } from "../../src";
import { checkGpuErrors, device } from "./device";

/** Distinct values, so a field read from the wrong place never matches by accident. */
class Values {
	constructor(private n: number) {}
	/** Never a whole number: reading a float as an integer or the other way round shows up. */
	f = () => ++this.n + 0.5;
	u = (max = 1 << 20) => (++this.n * 37) % max;
	/** Negative, so a missing sign extension shows up. */
	i = (max = 1 << 20) => -1 - ((++this.n * 37) % max);
	b = () => ++this.n % 3 === 0;
	many = <T>(count: number, make: () => T): T[] => Array.from({ length: count }, make);
}

interface Case {
	/** Definition of `Case` and the types it needs. */
	types: Record<string, unknown>;
	value: (v: Values) => Record<string, unknown>;
	autoPack?: boolean;
	/** Also check the buffer as a plain WGSL struct (only layouts WGSL can express itself). */
	native?: boolean;
	/** `Case` is a union and every value is this variant of it. */
	variant?: string;
	/** Holds values the shader only sees as raw words, so check that copying them loses nothing. */
	copyOnly?: boolean;
	/** Reason why a failure is known and not ours. */
	todo?: string;
}

/** Variants with fields down to a byte, so the payload doesn't always start on a word. */
const VARIANTS = {
	Rope: { kind: "'rope'", n: "u8", v: "vec3f", w: "f32" },
	Tiny: { kind: "'tiny'", n: "u8" },
	Wee: { kind: "'wee'", n: "u8", m: "u8" },
	Mid: { kind: "'mid'", s: "u16" },
};

const CASES: Record<string, Case> = {
	"words": {
		types: { Case: { a: "u32", b: "f32", c: "i32" } },
		value: (v) => ({ a: v.u(), b: v.f(), c: v.i() }),
		native: true,
	},
	"vectors": {
		types: { Case: { v2: "vec2f", v3: "vec3f", t: "f32", v4: "vec4f" } },
		value: (v) => ({ v2: v.many(2, v.f), v3: v.many(3, v.f), t: v.f(), v4: v.many(4, v.f) }),
		native: true,
	},
	"array of vec3": {
		types: { Case: { dirs: "vec3f[] == 4", tail: "f32" } },
		value: (v) => ({ dirs: v.many(4, () => v.many(3, v.f)), tail: v.f() }),
		native: true,
	},
	"alias of vec3 as a field": {
		types: { Dir: "vec3f", Case: { d: "Dir", tail: "f32" } },
		value: (v) => ({ d: v.many(3, v.f), tail: v.f() }),
		native: true,
	},
	"array of vec3 aliases": {
		types: { Dir: "vec3f", Case: { dirs: "Dir[] == 2", tail: "f32" } },
		value: (v) => ({ dirs: v.many(2, () => v.many(3, v.f)), tail: v.f() }),
		native: true,
	},
	"nested struct": {
		types: { Inner: { v: "vec3f", w: "u32" }, Case: { head: "f32", s: "Inner", tail: "f32" } },
		value: (v) => ({ head: v.f(), s: { v: v.many(3, v.f), w: v.u() }, tail: v.f() }),
		native: true,
	},
	"array of structs": {
		types: { Inner: { v: "vec3f" }, Case: { list: "Inner[] == 3", tail: "f32" } },
		value: (v) => ({ list: v.many(3, () => ({ v: v.many(3, v.f) })), tail: v.f() }),
		native: true,
	},
	"array of vec2": {
		types: { Case: { m: "vec2f[] == 3", tail: "f32" } },
		value: (v) => ({ m: v.many(3, () => v.many(2, v.f)), tail: v.f() }),
		native: true,
	},
	"array of array aliases": {
		types: { Row: "f32[] == 5", Case: { rows: "Row[] == 2", tail: "f32" } },
		value: (v) => ({ rows: v.many(2, () => v.many(5, v.f)), tail: v.f() }),
		native: true,
	},
	"bytes and shorts": {
		types: { Case: { a: "u8", b: "u8", c: "u16", tail: "u32" } },
		value: (v) => ({ a: v.u(256), b: v.u(256), c: v.u(65536), tail: v.u() }),
	},
	"signed bytes and shorts": {
		types: { Case: { a: "i8", b: "i16", tail: "i32" } },
		value: (v) => ({ a: v.i(128), b: v.i(32768), tail: v.i() }),
	},
	"byte vectors": {
		types: { Case: { rgba: "u8[] == 4", rgb: "u8[] == 3", d: "u8", uv: "u8[] == 2", e: "u8" } },
		value: (v) => {
			const byte = () => v.u(256);
			return { rgba: v.many(4, byte), rgb: v.many(3, byte), d: byte(), uv: v.many(2, byte), e: byte() };
		},
	},
	"byte array": {
		types: { Case: { head: "u8", bytes: "u8[] == 6", tail: "u32" } },
		value: (v) => ({ head: v.u(256), bytes: v.many(6, () => v.u(256)), tail: v.u() }),
	},
	"signed byte array": {
		types: { Case: { bytes: "i8[] == 6", tail: "u32" } },
		value: (v) => ({ bytes: v.many(6, () => v.i(128)), tail: v.u() }),
	},
	"short vectors and arrays": {
		types: { Case: { uv: "u16[] == 2", k: "u16[] == 3", list: "u16[] == 5", tail: "u32" } },
		value: (v) => {
			const short = () => v.u(65536);
			return { uv: v.many(2, short), k: v.many(3, short), list: v.many(5, short), tail: v.u() };
		},
	},
	"booleans": {
		types: { Case: { on: "boolean", off: "boolean", flags: "boolean[] == 5", tail: "u32" } },
		value: (v) => ({ on: v.b(), off: v.b(), flags: v.many(5, v.b), tail: v.u() }),
	},
	"booleans, autoPack": {
		types: { Case: { on: "boolean", off: "boolean", flags: "boolean[] == 5", tail: "u32" } },
		value: (v) => ({ on: v.b(), off: v.b(), flags: v.many(5, v.b), tail: v.u() }),
		autoPack: true,
	},
	"bit fields, autoPack": {
		types: { Case: { a: "u1", b: "u3", c: "u4", x: "u5", y: "u5", tail: "u32" } },
		value: (v) => ({ a: v.u(2), b: v.u(8), c: v.u(16), x: v.u(32), y: v.u(32), tail: v.u() }),
		autoPack: true,
		todo: "schema-pop plans a narrow field past bit 8 with `size: 1`, so its CPU codec drops it",
	},
	"bit fields in one byte, autoPack": {
		types: { Case: { a: "u1", b: "u3", c: "u4", tail: "u32" } },
		value: (v) => ({ a: v.u(2), b: v.u(8), c: v.u(16), tail: v.u() }),
		autoPack: true,
	},
	"small structs": {
		types: { Small: { a: "u8", b: "u8" }, Case: { list: "Small[] == 3", s: "Small", tail: "u32" } },
		value: (v) => {
			const small = () => ({ a: v.u(256), b: v.u(256) });
			return { list: v.many(3, small), s: small(), tail: v.u() };
		},
	},
	"struct of six bytes": {
		types: { Six: { x: "u16", y: "u16", z: "u16" }, Case: { s: "Six", next: "u16", tail: "u32" } },
		value: (v) => ({ s: { x: v.u(65536), y: v.u(65536), z: v.u(65536) }, next: v.u(65536), tail: v.u() }),
	},
	"alias of a short": {
		types: { Id: "u16", Case: { x: "Id", y: "Id", tail: "u32" } },
		value: (v) => ({ x: v.u(65536), y: v.u(65536), tail: v.u() }),
	},
	"enums": {
		types: { Mode: "'red' | 'green' | 'blue'", Case: { m: "Mode", list: "Mode[] == 5", tail: "u32" } },
		value: (v) => {
			const mode = () => ["red", "green", "blue"][v.u(3)]!;
			return { m: mode(), list: v.many(5, mode), tail: v.u() };
		},
	},
	"matrix": {
		types: { Case: { m: "mat3x3f", tail: "f32" } },
		value: (v) => ({ m: v.many(3, () => v.many(3, v.f)), tail: v.f() }),
	},
	"three floats at any word": {
		types: { Case: { head: "f32", v: "f32[] == 3", tail: "f32" } },
		value: (v) => ({ head: v.f(), v: v.many(3, v.f), tail: v.f() }),
	},
	"array of six-byte structs": {
		types: { Six: { x: "u16", y: "u16", z: "u16" }, Case: { head: "u16", list: "Six[] == 3", tail: "u8" } },
		value: (v) => {
			const six = () => ({ x: v.u(65536), y: v.u(65536), z: v.u(65536) });
			return { head: v.u(65536), list: v.many(3, six), tail: v.u(256) };
		},
	},
	"array of three-byte structs": {
		types: { Rgb: { r: "u8", g: "u8", b: "u8" }, Case: { head: "u8", list: "Rgb[] == 3", one: "Rgb" } },
		value: (v) => {
			const rgb = () => ({ r: v.u(256), g: v.u(256), b: v.u(256) });
			return { head: v.u(256), list: v.many(3, rgb), one: rgb() };
		},
	},
	"record shorter than a word": {
		types: { Case: { a: "u8", b: "u16" } },
		value: (v) => ({ a: v.u(256), b: v.u(65536) }),
	},
	"union, word-aligned payload": {
		types: { ...VARIANTS, Case: "Rope | Tiny" },
		value: (v) => ({ kind: "rope", n: v.u(256), v: v.many(3, v.f), w: v.f() }),
		variant: "Rope",
	},
	"union, one-byte alignment": {
		types: { ...VARIANTS, Case: "Tiny | Wee" },
		value: (v) => ({ kind: "wee", n: v.u(256), m: v.u(256) }),
		variant: "Wee",
	},
	"union, two-byte alignment": {
		types: { ...VARIANTS, Case: "Mid | Tiny" },
		value: (v) => ({ kind: "mid", s: v.u(65536) }),
		variant: "Mid",
	},
	"unions as fields": {
		types: {
			...VARIANTS, Big: "Rope | Tiny", Bytes: "Tiny | Wee", Shorts: "Mid | Tiny",
			Case: { head: "u8", j: "Bytes", k: "Shorts", b: "Big", list: "Shorts[] == 3", tail: "u8" },
		},
		value: (v) => {
			const mid = () => ({ kind: "mid", s: v.u(65536) });
			return {
				head: v.u(256), j: { kind: "wee", n: v.u(256), m: v.u(256) }, k: mid(),
				b: { kind: "rope", n: v.u(256), v: v.many(3, v.f), w: v.f() }, list: v.many(3, mid), tail: v.u(256),
			};
		},
		copyOnly: true,
	},
	"anonymous struct": {
		types: { Case: { head: "u8", s: { a: "u16", b: "u8" }, tail: "u32" } },
		value: (v) => ({ head: v.u(256), s: { a: v.u(65536), b: v.u(256) }, tail: v.u() }),
		copyOnly: true,
	},
};

/** Every scalar inside a value, with its WGSL path. A variant's `kind` is left out: its tag says the same. */
function leaves(value: unknown, path: string): { path: string; value: number | boolean | string }[] {
	if (typeof value === "object" && value !== null) {
		const isList = Array.isArray(value) || ArrayBuffer.isView(value);
		return Object.entries(value).filter(([key]) => key !== "kind")
			.flatMap(([key, item]) => leaves(item, isList ? `${path}[${key}]` : `${path}.${key}`));
	}
	return [{ path, value: value as number | boolean | string }];
}

// Enum constants: every case with enums calls its type `Mode`.
const readLeaf = (path: string, value: unknown): string =>
	typeof value === "string" ? `f32(u32(${path} == Mode_${value}))` : `f32(${path})`;
const expectedLeaf = (value: unknown): number => (typeof value === "string" ? 1 : Number(value));
const literal = (value: unknown): string =>
	typeof value === "string" ? `Mode_${value}` : String(Number(value));
const assign = (target: string, value: unknown): string =>
	leaves(value, target).map((leaf) => `${leaf.path} = ${literal(leaf.value)};`).join("\n");

interface Part {
	/** Indexes of the element in its field, outermost first. */
	at: number[];
	/** The same as a WGSL expression after the field, and as extra arguments of an accessor. */
	path: string;
	args: string;
}

/** What a field has accessors for: every element of a list, or the field itself. Vectors are not lists. */
function partsOf(value: unknown, at: number[] = []): Part[] {
	const isList = Array.isArray(value) && (value.length > 4 || value.some((item) => typeof item !== "number"));
	if (isList) return (value as unknown[]).flatMap((item, k) => partsOf(item, [...at, k]));
	return [{ at, path: at.map((k) => `[${k}]`).join(""), args: at.map((k) => `, ${k}u`).join("") }];
}

/** Copy of `record` with one part of a field taken from `other`. */
function withPart(record: Record<string, any>, other: Record<string, any>, field: string, { at }: Part): Record<string, any> {
	const copy = structuredClone(record);
	const steps = [field, ...at];
	const last = steps.pop()!;
	const inside = (from: any): any => steps.reduce((value, step) => value[step], from);
	inside(copy)[last] = structuredClone(inside(other)[last]);
	return copy;
}

/** Typed arrays and arrays compare equal; so do 0/1 and booleans. */
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_, item) =>
	ArrayBuffer.isView(item) ? Array.from(item as unknown as number[]) : typeof item === "boolean" ? Number(item) : item));

type Representation = "packed" | "native";

interface Bench {
	engine: any;
	/** Buffer of `Case` records, written by the CPU codec. */
	records: (values: unknown[], readback?: boolean) => any;
	/** One workgroup; `id.x` numbers its invocations. */
	run: (resources: Record<string, unknown>, code: string, invocations?: number) => Promise<void>;
}

async function bench(
	entry: Pick<Case, "types" | "autoPack">,
	representation: Representation,
	body: (bench: Bench) => Promise<void>,
): Promise<void> {
	const $ = scope({ ...wgsl.import(), ...entry.types } as any);
	const engine = Sandblaster.create($ as any, {
		schema: { autoPack: entry.autoPack ?? false },
	} as any) as any;
	const records = (values: unknown[], readback = false) =>
		engine.buffer(engine.type("Case"), { representation, count: values.length, value: values.length === 1 ? values[0] : values, readback });
	const run = async (resources: Record<string, unknown>, code: string, invocations = 1) => {
		const params = engine.type({ id: "global_invocation_id" });
		const program = engine.compute({ label: "case", resources, compute: { params, workgroupSize: invocations, code } });
		const result = await engine.compile({ device });
		const failed = result.programs.find((item: any) => item.status === "failed");
		if (failed) throw new Error(`${failed.errors.map((e: any) => `${e.lineNum}: ${e.message}`).join("\n")}\n${failed.source}`);
		engine.computePass((pass: any) => pass.run(program, { items: 1 }));
		await checkGpuErrors();
	};
	try {
		await body({ engine, records, run });
	} catch (error) {
		// Or the next case gets blamed for the validation errors of this one.
		await checkGpuErrors().catch(() => {});
		throw error;
	} finally {
		engine.destroy();
	}
}

/** Runs `setup` and compares WGSL expressions (all `f32`) with the numbers they should give. */
async function probes({ engine, run }: Bench, resources: Record<string, unknown>, setup: string, expected: Record<string, number>) {
	const names = Object.keys(expected);
	const count = Math.max(2, names.length);
	const probe = engine.buffer(engine.type("f32"), { count, readback: true });
	await run({ ...resources, probe }, `${setup}\n${names.map((name, i) => `probe[${i}] = ${name};`).join("\n")}`);
	const got: number[] = await probe.readback({ count });
	assert.deepEqual(Object.fromEntries(names.map((name, i) => [name, got[i]])), expected);
}

/** CPU writes two records, WGSL reads every scalar of the second one. */
const reads = (entry: Case, representation: Representation, setup: string, root: string) =>
	bench(entry, representation, (b) => {
		const value = entry.value(new Values(100));
		return probes(b, { source: b.records([entry.value(new Values(0)), value]) }, setup, Object.fromEntries(
			leaves(value, root).map((leaf) => [readLeaf(leaf.path, leaf.value), expectedLeaf(leaf.value)]),
		));
	});

/** WGSL writes, the CPU codec reads. `source`, if given, is there for the code to read from. */
const writes = (entry: Case, representation: Representation, before: unknown[], code: string, after: unknown[], source?: unknown[]) =>
	bench(entry, representation, async ({ records, run }) => {
		const sink = records(before, true);
		await run({ sink, ...(source ? { source: records(source) } : {}) }, code);
		assert.deepEqual(plain(await sink.readback({ count: before.length })), plain(after));
	});

for (const [name, entry] of Object.entries(CASES)) {
	describe(name, () => {
		const check = (what: string, body: () => Promise<void>) =>
			test(`${name}: ${what}`, entry.todo ? { todo: entry.todo } : {}, body);
		const first = entry.value(new Values(0));
		const second = entry.value(new Values(100));
		const fields = Object.keys(first).filter((field) => field !== "kind");
		// Record k gets field k only; everything else in it has to survive.
		const untouched = [first, ...fields.map(() => first)];
		const oneFieldEach = [first, ...fields.map((field) => ({ ...first, [field]: second[field] }))];

		const variant = entry.variant?.toLowerCase();
		const unpack = variant ? `unpack_case_as_${variant}` : "unpack_case";
		const pack = variant ? `pack_case_from_${variant}` : "pack_case";
		const get = variant ? `source_${variant}` : "source";
		const set = variant ? `sink_set_${variant}` : "sink_set";
		const makeValue = `var v: ${entry.variant ?? "Case"};\n${assign("v", second)}`;

		if (entry.copyOnly) {
			check("unpack and pack", () => writes(
				entry, "packed", [first, first], "sink[1] = pack_case(unpack_case(source[1]));", [first, second], [first, second],
			));
			check("field getters and setters", () => writes(
				entry, "packed", untouched,
				fields.flatMap((field, k) => partsOf(second[field]).map(({ args }) =>
					`sink_set_${field}(${k + 1}u${args}, source_${field}(1u${args}));`)).join("\n"),
				oneFieldEach, [first, second],
			));
			return;
		}

		check("unpack", () => reads(entry, "packed", `let v = ${unpack}(source[1]);`, "v"));
		check("field getters", () => reads(
			entry, "packed",
			[
				`var v: ${entry.variant ?? "Case"};`,
				...fields.flatMap((field) => partsOf(second[field]).map(({ path, args }) => `v.${field}${path} = ${get}_${field}(1u${args});`)),
			].join("\n"), "v",
		));
		check("pack", () => writes(entry, "packed", [first, first], `${makeValue}\nsink[1] = ${pack}(v);`, [first, second]));
		check("field setters leave the neighbours alone", () => writes(
			entry, "packed", untouched,
			`${makeValue}\n${fields.flatMap((field, k) => partsOf(second[field]).map(({ path, args }) =>
				`${set}_${field}(${k + 1}u${args}, v.${field}${path});`)).join("\n")}`,
			oneFieldEach,
		));

		// Record k gets one element of one list.
		const lists = fields.map((field) => ({ field, part: partsOf(second[field])[1] })).filter(({ part }) => part);
		if (lists.length > 0) {
			check("element setters leave the other elements alone", () => writes(
				entry, "packed", [first, ...lists.map(() => first)],
				`${makeValue}\n${lists.map(({ field, part }, k) =>
					`${set}_${field}(${k + 1}u${part!.args}, v.${field}${part!.path});`).join("\n")}`,
				[first, ...lists.map(({ field, part }) => withPart(first, second, field, part!))],
			));
		}

		if (variant) {
			check("tag", () => bench(entry, "packed", (b) => probes(b, { source: b.records([first, second]) }, "", {
				[`f32(u32(source_tag(1u) == CaseTag_${entry.variant}))`]: 1,
				[`f32(u32(get_case_tag(source[1]) == CaseTag_${entry.variant}))`]: 1,
			})));
		}
		if (entry.native) {
			check("native read", () => reads(entry, "native", "", "source[1]"));
			check("native write", () => writes(entry, "native", [first, first], assign("sink[1]", second), [first, second]));
		}
	});
}

test("unions as fields: tags and the fields of their variants", async () => {
	const entry = CASES["unions as fields"]!;
	const first = entry.value(new Values(0)) as any;
	const second = entry.value(new Values(100)) as any;
	await bench(entry, "packed", (b) => probes(b, { source: b.records([first, second]) }, "", {
		"f32(u32(source_j_tag(1u) == BytesTag_Wee))": 1,
		"f32(u32(source_k_tag(1u) == ShortsTag_Mid))": 1,
		"f32(u32(source_b_tag(1u) == BigTag_Rope))": 1,
		"f32(u32(source_list_tag(1u, 2u) == ShortsTag_Mid))": 1,
		"f32(source_j_wee_m(1u))": second.j.m,
		"f32(source_list_mid_s(1u, 1u))": second.list[1].s,
		"source_b_rope_v(1u).z": second.b.v[2],
		"source_b_rope_w(1u)": second.b.w,
	}));
	const after = structuredClone(first);
	after.j.n = 9;
	after.list[1].s = 777;
	after.b.w = 2.5;
	await writes(entry, "packed", [first, first],
		"sink_set_j_wee_n(1u, 9u); sink_set_list_mid_s(1u, 1u, 777u); sink_set_b_rope_w(1u, 2.5);", [first, after]);
});

// Without the codec, which can't write these yet (see the `todo` above): the word follows from the plan.
test("bit fields past the first byte take the bits the plan gives them", () => {
	const types = { Case: { a: "u1", b: "u3", c: "u4", x: "u5", y: "u5", tail: "u32" } };
	const empty = { a: 0, b: 0, c: 0, x: 0, y: 0, tail: 0 };
	const word = 1 | (6 << 1) | (3 << 4) | (8 << 8) | (13 << 13);
	return bench({ types, autoPack: true }, "packed", (b) => probes(
		b, { sink: b.records([empty, empty]) },
		`var v: Case;\nv.a = 1u; v.b = 6u; v.c = 3u; v.x = 8u; v.y = 13u;
		sink[0] = pack_case(v);
		sink_set_a(1u, 1u); sink_set_b(1u, 6u); sink_set_c(1u, 3u); sink_set_x(1u, 8u); sink_set_y(1u, 13u);
		let read = unpack_case(sink[0]);`,
		{ "f32(sink[0][0])": word, "f32(sink[1][0])": word, "f32(read.x)": 8, "f32(read.y)": 13, "f32(sink_x(1u))": 8, "f32(sink_y(1u))": 13 },
	));
});

describe("packed with atomics", () => {
	const types = {
		Pair: { x: "au32", y: "ai32" },
		Hit: { at: "vec2f", mass: "f32", dir: "vec3f" },
		Case: { n: "au32", deltas: "Pair[] == 3", next: "u32[] == 5", hits: "Hit[] == 2", v: "vec3f", spin: "ai32", end: "f32" },
	};
	const make = (v: Values) => ({
		n: v.u(), deltas: v.many(3, () => ({ x: v.u(), y: v.i() })), next: v.many(5, () => v.u()),
		hits: v.many(2, () => ({ at: v.many(2, v.f), mass: v.f(), dir: v.many(3, v.f) })),
		v: v.many(3, v.f), spin: v.i(), end: v.f(),
	});
	const first = make(new Values(0));
	const second = make(new Values(100));
	const everyRead = {
		"f32(source_n(1u))": second.n,
		"f32(source_deltas_x(1u, 2u))": second.deltas[2]!.x,
		"f32(source_deltas_y(1u, 1u))": second.deltas[1]!.y,
		"f32(source_next(1u, 4u))": second.next[4]!,
		"source_hits(1u, 1u).dir.z": second.hits[1]!.dir[2]!,
		"source_hits(1u, 1u).mass": second.hits[1]!.mass,
		"source_hits_at(1u, 1u).y": second.hits[1]!.at[1]!,
		"source_hits_mass(1u, 0u)": second.hits[0]!.mass,
		"source_v(1u).z": second.v[2]!,
		"f32(source_spin(1u))": second.spin,
		"source_end(1u)": second.end,
	};

	test("packed with atomics: getters", () => bench({ types }, "packed", (b) =>
		probes(b, { source: b.records([first, second]) }, "", everyRead)));

	test("packed with atomics: getters of a read-only binding", () => bench({ types }, "packed", (b) =>
		probes(b, { source: { resource: b.records([first, second]), buffer: { type: "read-only-storage" } } }, "", everyRead)));

	test("packed with atomics: setters leave the neighbours alone", () => bench({ types }, "packed", async ({ records, run }) => {
		const sink = records([first, first], true);
		await run({ sink }, `
			sink_set_n(1u, 7u); sink_set_deltas_y(1u, 1u, -9); sink_set_next(1u, 3u, 11u);
			sink_set_hits(1u, 0u, Hit(vec2f(1.5, 2.5), 3.5, vec3f(4.5, 5.5, 6.5))); sink_set_hits_mass(1u, 1u, 8.5);
			sink_set_v(1u, vec3f(1.25, 2.25, 3.25)); sink_set_spin(1u, -4);`);
		const after = structuredClone(first);
		Object.assign(after, { n: 7, v: [1.25, 2.25, 3.25], spin: -4 });
		after.deltas[1]!.y = -9;
		after.next[3] = 11;
		after.hits[0] = { at: [1.5, 2.5], mass: 3.5, dir: [4.5, 5.5, 6.5] };
		after.hits[1]!.mass = 8.5;
		assert.deepEqual(plain(await sink.readback({ count: 2 })), plain([first, after]));
	}));

	// One record this time, so the buffer is a flat array and not an array of them.
	test("packed with atomics: operations from many invocations at once", () => bench({ types }, "packed", async ({ records, run }) => {
		const sink = records([{ ...first, n: 100, spin: 5, next: [0, 0, 0, 0, 1000] }], true);
		await run({ sink }, `
			sink_n_add(3u); sink_spin_sub(2);
			sink_deltas_x_max(0u, 5000000u + id.x); sink_deltas_x_min(1u, id.x); sink_deltas_y_exchange(0u, -77);
			let word = &sink[sink_deltas_y_word(2u)];
			let claimed = atomicCompareExchangeWeak(word, bitcast<u32>(${first.deltas[2]!.y}), 1u);
			if (id.x < 4u) { sink_set_next(id.x, sink_next(4u) + id.x); }`, 64);
		const after = structuredClone(first);
		Object.assign(after, { n: 100 + 64 * 3, spin: 5 - 64 * 2, next: [1000, 1001, 1002, 1003, 1000] });
		after.deltas = [{ x: 5000063, y: -77 }, { x: 0, y: first.deltas[1]!.y }, { x: first.deltas[2]!.x, y: 1 }];
		const [got] = [await sink.readback({ count: 1 })].flat();
		assert.deepEqual(plain(got), plain(after));
	}));
});

// Bound natively, a struct with atomics has to have its members where the plan puts them.
test("struct with atomics: every member is where the codec put it", () => {
	const types = {
		Dir: "vec3f",
		Case: {
			n: "au32", v: "vec3f", w: "f32", d: "Dir", t: "f32", list: "vec3f[] == 2", dirs: "Dir[] == 2",
			bytes: "u8[] == 8", plain: "f32[] == 3", hits: "au32[] == 3", end: "f32",
		},
	};
	const make = (v: Values) => ({
		n: v.u(), v: v.many(3, v.f), w: v.f(), d: v.many(3, v.f), t: v.f(),
		list: v.many(2, () => v.many(3, v.f)), dirs: v.many(2, () => v.many(3, v.f)),
		bytes: v.many(8, () => v.u(256)), plain: v.many(3, v.f), hits: v.many(3, () => v.u()), end: v.f(),
	});
	const value = make(new Values(100));
	return bench({ types }, "native", (b) => probes(
		b, { source: b.records([make(new Values(0)), value]) }, "",
		{
			"f32(atomicLoad(&source[1].n))": value.n,
			"source[1].v.z": value.v[2]!,
			"source[1].w": value.w,
			"bitcast<f32>(source[1].d[2])": value.d[2]!,
			"source[1].t": value.t,
			"source[1].list[1].y": value.list[1]![1]!,
			"bitcast<f32>(source[1].dirs[1][1])": value.dirs[1]![1]!,
			"f32(extractBits(source[1].bytes[1], 8u, 8u))": value.bytes[5]!,
			"source[1].plain[2]": value.plain[2]!,
			"f32(atomicLoad(&source[1].hits[2]))": value.hits[2]!,
			"source[1].end": value.end,
		},
	));
});
