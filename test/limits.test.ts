import { describe, expect, test } from "bun:test";
import { scope, wgsl } from "@schema-pop/schema";
import { Sandblaster } from "../src";
import type { LinkLimits } from "../src";

const $ = () => scope({
	...wgsl.import(),
	Pair: { a: "u32", b: "u32" },
	// `pairs` starts 8 bytes before the 32 KiB line, so only its second half and `tail` are past it.
	Big: { head: "u32[] == 8190", pairs: "Pair[] == 4", tail: "f32" },
	Late: { pad: "u32[] == 8191", pair: "Pair" },
	Position: { position: "builtin_position" },
});

/** One compute program using `buffers` (name → type) and one render program using `a` in its vertex stage. */
function link(limits: LinkLimits | undefined, options: {
	buffers?: Record<string, { type: string; representation?: "packed" | "native"; uniform?: boolean }>;
	workgroupSize?: number | [number, number, number];
	perLink?: LinkLimits;
} = {}) {
	const engine = Sandblaster.create($() as any, limits ? { limits } : {}) as any;
	const resources = Object.fromEntries(Object.entries(options.buffers ?? {}).map(([name, { type, representation, uniform }]) => {
		const resource = engine.buffer(engine.type(type), { representation: representation ?? "native" });
		return [name, uniform ? { resource, buffer: { type: "uniform" } } : resource];
	}));
	engine.compute({ label: "work", resources, compute: { workgroupSize: options.workgroupSize ?? 1, code: "" } });
	return engine.link(options.perLink ? { limits: options.perLink } : {});
}

describe("Sandblaster link limits", () => {
	test("nothing is checked unless asked for", () => {
		expect(() => link(undefined, { buffers: { big: { type: "Big" } }, workgroupSize: 256 })).not.toThrow();
	});

	test("members of native storage structs have to start before maxStructMemberOffset", () => {
		const limits = { maxStructMemberOffset: 32768 };
		expect(() => link(limits, { buffers: { big: { type: "Big" } } }))
			.toThrow("native buffer type 'Big': members at byte 32768 or later: Big.tail (32792); bound in work");
		// Also inside a nested struct that itself starts below the line.
		expect(() => link(limits, { buffers: { late: { type: "Late" } } })).toThrow("Late.pair.b (32768)");
		// Packed words are one flat array, with no members to misplace.
		expect(() => link(limits, { buffers: { big: { type: "Big", representation: "packed" } } })).not.toThrow();
		expect(() => link(limits, { buffers: { big: { type: "Big", uniform: true } } })).not.toThrow();
	});

	test("counts storage buffers in each stage", () => {
		const buffers = { a: { type: "Pair" }, b: { type: "Pair" }, c: { type: "Pair", uniform: true } };
		expect(() => link({ maxStorageBuffersPerShaderStage: 1 }, { buffers }))
			.toThrow("compute 'work': 2 storage buffers in the compute stage, limit 1 (a, b)");
		expect(() => link({ maxStorageBuffersPerShaderStage: 2 }, { buffers })).not.toThrow();
		// The vertex limit says nothing about compute.
		expect(() => link({ maxStorageBuffersInVertexStage: 0 }, { buffers })).not.toThrow();
	});

	test("a buffer only counts in the render stage that uses it", () => {
		const render = (limits: LinkLimits) => {
			const engine = Sandblaster.create($() as any, { limits }) as any;
			const a = engine.buffer(engine.type("Pair"), { representation: "native" });
			engine.render({
				label: "draw",
				resources: { a: { resource: a, buffer: { type: "read-only-storage" } } },
				vertex: { returns: engine.type("Position"), code: "out.position = vec4f(f32(a.a));" },
			});
			return engine.link();
		};
		expect(() => render({ maxStorageBuffersInVertexStage: 0 }))
			.toThrow("render 'draw': 1 storage buffer in the vertex stage, limit 0 (a)");
		expect(() => render({ maxStorageBuffersInFragmentStage: 0 })).not.toThrow();
	});

	test("multiplies the workgroup size", () => {
		const limits = { maxComputeInvocationsPerWorkgroup: 128 };
		expect(() => link(limits, { workgroupSize: [8, 8, 4] })).toThrow("compute 'work': 256 invocations in a workgroup, limit 128");
		expect(() => link(limits, { workgroupSize: [8, 8, 2] })).not.toThrow();
	});

	test("lists every problem at once; limits given to link() win", () => {
		const options = { buffers: { big: { type: "Big" } }, workgroupSize: 256 };
		const limits = { maxStructMemberOffset: 32768, maxComputeInvocationsPerWorkgroup: 128 };
		expect(() => link(limits, options)).toThrow(/256 invocations[^]*Big\.tail/);
		expect(() => link(limits, { ...options, perLink: { maxStructMemberOffset: 65536, maxComputeInvocationsPerWorkgroup: 256 } })).not.toThrow();
	});
});
