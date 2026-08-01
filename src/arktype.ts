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

export interface ShaderParam {
	name: string;
	builtin: string;
	wgslType: string;
}

const COMPUTE_BUILTIN_TYPES: Record<string, string> = {
	global_invocation_id: "vec3u",
	local_invocation_id: "vec3u",
	local_invocation_index: "u32",
	workgroup_id: "vec3u",
	num_workgroups: "vec3u",
};

const COMPUTE_BUILTINS = new Set(Object.keys(COMPUTE_BUILTIN_TYPES));

function findRootMeta(node: any): Record<string, unknown> {
	return (
		node?.meta ??
		node?.internal?.meta ??
		node?.inner?.meta ??
		node?.inner?.value?.meta ??
		{}
	);
}

function readBuiltin(node: any): string | null {
	const meta = findRootMeta(node);
	if (typeof meta.shaderBuiltin === "string") return meta.shaderBuiltin;
	if (typeof meta.description === "string") {
		const match = /^@builtin\(([^)]+)\)$/.exec(meta.description.trim());
		if (match) return match[1]!;
	}
	return null;
}

/** Read the top-level fields of a parsed ArkType object as shader arguments. */
export function readComputeParams(params: ArkType | undefined): ShaderParam[] {
	if (!params) return [];
	const root = (params as any).internal;
	const structure = root?.structure ?? root?.inner?.structure;
	const props = structure?.propsByKey;
	if (!props || typeof props !== "object") {
		throw new Error("Compute params must be an object Type created by engine.type({...}).");
	}

	const result: ShaderParam[] = [];
	for (const [name, prop] of Object.entries(props as Record<string, any>)) {
		const value = prop?.inner?.value ?? prop?.value ?? prop?.inner;
		const builtin = readBuiltin(value);
		if (!builtin) {
			throw new Error(
				`Compute parameter '${name}' is missing shader builtin metadata.`,
			);
		}
		if (!COMPUTE_BUILTINS.has(builtin)) {
			throw new Error(
				`Builtin '${builtin}' is not valid for a compute entry point.`,
			);
		}
		result.push({
			name,
			builtin,
			wgslType: COMPUTE_BUILTIN_TYPES[builtin]!,
		});
	}
	return result;
}
