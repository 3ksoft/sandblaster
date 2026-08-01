import { scope } from "arktype";
import { wgsl } from "@schema-pop/schema";

/**
 * Compute builtins are normal ArkTypes carrying shader-only metadata.
 * schema-pop may ignore the metadata; Sandblaster reads it while emitting
 * entry-point parameters.
 */
const globalInvocationId = wgsl.type("vec3u").configure({
	description: "@builtin(global_invocation_id)",
	category: "shader-builtin",
});

const localInvocationId = wgsl.type("vec3u").configure({
	description: "@builtin(local_invocation_id)",
	category: "shader-builtin",
});

const localInvocationIndex = wgsl.type("u32").configure({
	description: "@builtin(local_invocation_index)",
	category: "shader-builtin",
});

const workgroupId = wgsl.type("vec3u").configure({
	description: "@builtin(workgroup_id)",
	category: "shader-builtin",
});

const numWorkgroups = wgsl.type("vec3u").configure({
	description: "@builtin(num_workgroups)",
	category: "shader-builtin",
});

/** Base vocabulary re-exported by Sandblaster applications. */
export const sandblaster = scope({
	...wgsl.export(),
	global_invocation_id: globalInvocationId,
	local_invocation_id: localInvocationId,
	local_invocation_index: localInvocationIndex,
	workgroup_id: workgroupId,
	num_workgroups: numWorkgroups,
});
