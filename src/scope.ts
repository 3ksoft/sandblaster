import { scope, type Type } from "arktype";
import { wgsl } from "@schema-pop/schema";

function builtin<T extends Type<any, any>>(
	type: T,
	name: string,
	wgslType: string,
): T {
	return type.configure({
		description: `@builtin(${name})`,
		category: `shader-type:${wgslType}`,
	}) as T;
}

/**
 * Decorate a WGSL value type as a user-defined shader IO location.
 * The returned Type can be placed in an application scope or used directly
 * inside engine.type({...}).
 */
export function shaderLocation<T extends Type<any, any>>(
	type: T,
	location: GPUIndex32,
): T {
	if (!Number.isInteger(location) || location < 0) {
		throw new Error(`Shader location must be a non-negative integer, got ${location}.`);
	}
	const meta = (type as any).meta ?? (type as any).internal?.meta ?? {};
	const wgslType = typeof meta.description === "string"
		? meta.description
		: (type as any).expression;
	if (typeof wgslType !== "string" || wgslType.length === 0) {
		throw new Error("shaderLocation() requires a WGSL value Type with a textual representation.");
	}
	return type.configure({
		description: `@location(${location})`,
		category: `shader-type:${wgslType}`,
	}) as T;
}

const globalInvocationId = builtin(
	wgsl.type("vec3u"),
	"global_invocation_id",
	"vec3u",
);
const localInvocationId = builtin(
	wgsl.type("vec3u"),
	"local_invocation_id",
	"vec3u",
);
const localInvocationIndex = builtin(
	wgsl.type("u32"),
	"local_invocation_index",
	"u32",
);
const workgroupId = builtin(wgsl.type("vec3u"), "workgroup_id", "vec3u");
const numWorkgroups = builtin(wgsl.type("vec3u"), "num_workgroups", "vec3u");

const vertexIndex = builtin(wgsl.type("u32"), "vertex_index", "u32");
const instanceIndex = builtin(wgsl.type("u32"), "instance_index", "u32");
const builtinPosition = builtin(wgsl.type("vec4f"), "position", "vec4f");
const frontFacing = builtin(wgsl.type("bool"), "front_facing", "bool");
const fragmentDepth = builtin(wgsl.type("f32"), "frag_depth", "f32");
const sampleIndex = builtin(wgsl.type("u32"), "sample_index", "u32");
const sampleMask = builtin(wgsl.type("u32"), "sample_mask", "u32");
const primitiveIndex = builtin(wgsl.type("u32"), "primitive_index", "u32");

// Small ready-to-use set sufficient for fullscreen passes. Arbitrary locations
// can be created with shaderLocation().
const location0Vec2f = wgsl.type("vec2f").configure({
	description: "@location(0)",
	category: "shader-type:vec2f",
});
const location0Vec4f = wgsl.type("vec4f").configure({
	description: "@location(0)",
	category: "shader-type:vec4f",
});

/** Base vocabulary re-exported by Sandblaster applications. */
export const sandblaster = scope({
	...wgsl.export(),
	global_invocation_id: globalInvocationId,
	local_invocation_id: localInvocationId,
	local_invocation_index: localInvocationIndex,
	workgroup_id: workgroupId,
	num_workgroups: numWorkgroups,
	vertex_index: vertexIndex,
	instance_index: instanceIndex,
	builtin_position: builtinPosition,
	front_facing: frontFacing,
	frag_depth: fragmentDepth,
	sample_index: sampleIndex,
	sample_mask: sampleMask,
	primitive_index: primitiveIndex,
	location0_vec2f: location0Vec2f,
	location0_vec4f: location0Vec4f,
});
