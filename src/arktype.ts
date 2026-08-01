import type { Scope } from "arktype";
import type { ArkType } from "./types";

export interface TypeAliasIndex {
	byIdentity: Map<object, string[]>;
	byExpression: Map<string, string[]>;
}

function isTypeLike(candidate: unknown): candidate is ArkType {
	return (
		candidate !== null &&
		(typeof candidate === "object" || typeof candidate === "function") &&
		typeof (candidate as any).expression === "string"
	);
}

function addUnique(
	map: Map<any, string[]>,
	key: any,
	name: string,
): void {
	const names = map.get(key) ?? [];
	if (!names.includes(name)) names.push(name);
	map.set(key, names);
}

function registerTypeAlias(
	index: TypeAliasIndex,
	name: string,
	candidate: unknown,
): void {
	if (!isTypeLike(candidate)) return;
	addUnique(index.byIdentity, candidate as object, name);
	addUnique(index.byExpression, candidate.expression, name);
}

/**
 * Build a lookup for the named types exported by an ArkType scope.
 *
 * `scope.export()` returns a Module rather than a plain enumerable record, and
 * ArkType Types are callable (`typeof type === "function"`). Use the scope's
 * public name-resolution APIs instead of inspecting the module with
 * Object.entries().
 */
export function buildTypeAliasIndex(scope: Scope<any>): TypeAliasIndex {
	const index: TypeAliasIndex = {
		byIdentity: new Map(),
		byExpression: new Map(),
	};

	const exportedNames = ((scope as any).exportedNames ?? []) as readonly string[];
	for (const name of exportedNames) {
		// The resolved export is the canonical object held by the scope.
		registerTypeAlias(index, name, (scope as any).resolve(name));

		// This is the exact path exposed as engine.type(name). Depending on
		// ArkType's alias collapsing/interning it can be a different wrapper.
		registerTypeAlias(index, name, (scope.type as any)(name));
	}

	return index;
}

function resolveUniqueName(
	names: readonly string[] | undefined,
	context: string,
): string | undefined {
	if (!names || names.length === 0) return undefined;
	if (names.length === 1) return names[0]!;
	throw new Error(
		`${context} is exported under multiple names (${names.join(", ")}). ` +
		"Sandblaster cannot infer which schema root should be linked.",
	);
}

export function resolveNamedType(
	type: ArkType,
	index: TypeAliasIndex,
): string {
	const direct = resolveUniqueName(
		index.byIdentity.get(type as object),
		"This ArkType instance",
	);
	if (direct) return direct;

	const expression = (type as any).expression;
	if (typeof expression === "string") {
		const byExpression = resolveUniqueName(
			index.byExpression.get(expression),
			`Type expression '${expression}'`,
		);
		if (byExpression) return byExpression;
	}

	throw new Error(
		"Buffer resources require a named type exported by the engine scope.",
	);
}

export type ShaderStage = "compute" | "vertex" | "fragment";
export type ShaderDirection = "input" | "output";

export interface ShaderInterfaceField {
	name: string;
	attribute: string;
	wgslType: string;
	builtin?: string;
	location?: number;
}

const BUILTIN_TYPES: Record<string, string> = {
	global_invocation_id: "vec3u",
	local_invocation_id: "vec3u",
	local_invocation_index: "u32",
	workgroup_id: "vec3u",
	num_workgroups: "vec3u",
	vertex_index: "u32",
	instance_index: "u32",
	position: "vec4f",
	front_facing: "bool",
	frag_depth: "f32",
	sample_index: "u32",
	sample_mask: "u32",
	primitive_index: "u32",
};

const LEGAL_BUILTINS: Record<ShaderStage, Record<ShaderDirection, ReadonlySet<string>>> = {
	compute: {
		input: new Set([
			"global_invocation_id",
			"local_invocation_id",
			"local_invocation_index",
			"workgroup_id",
			"num_workgroups",
		]),
		output: new Set(),
	},
	vertex: {
		input: new Set(["vertex_index", "instance_index"]),
		output: new Set(["position"]),
	},
	fragment: {
		input: new Set([
			"position",
			"front_facing",
			"sample_index",
			"sample_mask",
			"primitive_index",
		]),
		output: new Set(["frag_depth", "sample_mask"]),
	},
};

function findRootMeta(node: any): Record<string, unknown> {
	return (
		node?.meta ??
		node?.internal?.meta ??
		node?.inner?.meta ??
		node?.inner?.value?.meta ??
		{}
	);
}

function readBuiltin(meta: Record<string, unknown>): string | null {
	if (typeof meta.shaderBuiltin === "string") return meta.shaderBuiltin;
	if (typeof meta.description === "string") {
		const match = /^@builtin\(([^)]+)\)$/.exec(meta.description.trim());
		if (match) return match[1]!;
	}
	return null;
}

function readLocation(meta: Record<string, unknown>): number | null {
	if (typeof meta.shaderLocation === "number") return meta.shaderLocation;
	if (typeof meta.description === "string") {
		const match = /^@location\((\d+)\)$/.exec(meta.description.trim());
		if (match) return Number(match[1]);
	}
	return null;
}

function readShaderType(meta: Record<string, unknown>): string | null {
	if (typeof meta.shaderType === "string") return meta.shaderType;
	if (typeof meta.category === "string" && meta.category.startsWith("shader-type:")) {
		return meta.category.slice("shader-type:".length);
	}
	return null;
}

function readObjectProps(type: ArkType, context: string): Record<string, any> {
	const root = (type as any).internal;
	const structure = root?.structure ?? root?.inner?.structure;
	const props = structure?.propsByKey;
	if (!props || typeof props !== "object") {
		throw new Error(`${context} must be an object Type created by engine.type({...}) or engine.type(name).`);
	}
	return props as Record<string, any>;
}

/** Read top-level fields of a parsed ArkType object as a shader stage interface. */
export function readShaderInterface(
	type: ArkType | undefined,
	stage: ShaderStage,
	direction: ShaderDirection,
	context: string,
): ShaderInterfaceField[] {
	if (!type) return [];
	const props = readObjectProps(type, context);
	const result: ShaderInterfaceField[] = [];
	const usedBuiltins = new Set<string>();
	const usedLocations = new Set<number>();

	for (const [name, prop] of Object.entries(props)) {
		const value = prop?.inner?.value ?? prop?.value ?? prop?.inner;
		const meta = findRootMeta(value);
		const builtin = readBuiltin(meta);
		const location = readLocation(meta);

		if (builtin !== null && location !== null) {
			throw new Error(`${context} field '${name}' cannot be both a builtin and a location.`);
		}

		if (builtin !== null) {
			if (!LEGAL_BUILTINS[stage][direction].has(builtin)) {
				throw new Error(
					`Builtin '${builtin}' is not valid for ${stage} ${direction}.`,
				);
			}
			if (usedBuiltins.has(builtin)) {
				throw new Error(`${context} contains duplicate builtin '${builtin}'.`);
			}
			usedBuiltins.add(builtin);
			const wgslType = readShaderType(meta) ?? BUILTIN_TYPES[builtin];
			if (!wgslType) {
				throw new Error(`${context} builtin '${builtin}' is missing its WGSL value type.`);
			}
			result.push({
				name,
				builtin,
				attribute: `@builtin(${builtin})`,
				wgslType,
			});
			continue;
		}

		if (location !== null) {
			if (stage === "compute") {
				throw new Error(`@location(${location}) is not valid for a compute entry point.`);
			}
			if (!Number.isInteger(location) || location < 0) {
				throw new Error(`${context} field '${name}' has invalid shader location ${location}.`);
			}
			if (usedLocations.has(location)) {
				throw new Error(`${context} contains duplicate @location(${location}).`);
			}
			usedLocations.add(location);
			const wgslType = readShaderType(meta);
			if (!wgslType) {
				throw new Error(
					`${context} field '${name}' is missing shader value type metadata for @location(${location}).`,
				);
			}
			result.push({
				name,
				location,
				attribute: `@location(${location})`,
				wgslType,
			});
			continue;
		}

		if (stage === "compute") {
			throw new Error(`Compute parameter '${name}' is missing shader builtin metadata.`);
		}
		throw new Error(`${context} field '${name}' is missing shader builtin or location metadata.`);
	}

	return result;
}

/** Compatibility helper for the compute linker. */
export function readComputeParams(params: ArkType | undefined): ShaderInterfaceField[] {
	return readShaderInterface(params, "compute", "input", "Compute params");
}
