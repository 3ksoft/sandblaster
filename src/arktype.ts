import type { Scope } from "arktype";
import type { ArkType } from "./types";

export interface TypeAliasIndex {
	byIdentity: Map<object, string[]>;
	byExpression: Map<string, string[]>;
	/**
	 * Exported names by parsed node (`Type.internal`). ArkType reuses an alias's
	 * node wherever the alias is referenced (fields, array elements, union
	 * branches), so the node identifies the reference even where the expression
	 * does not: ArkType 3 abbreviates long element expressions (`"...[] == 32"`).
	 * Structurally equal aliases may share a node, hence several names.
	 */
	byNode: Map<object, string[]>;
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
	const node = (candidate as { internal?: unknown }).internal;
	if (node && typeof node === "object") addUnique(index.byNode, node, name);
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
		byNode: new Map(),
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

/**
 * A schema root for surgical analysis. Named scope types pass through with
 * their exported name; anonymous types (inline expressions such as
 * `engine.type("u32[] == 1024")`) carry a synthesized identifier that is only
 * used as the plan/WGSL key and is never user-visible.
 */
export interface SurgicalRoot {
	name: string;
	instance: unknown;
}

function namedReferencesOf(
	type: unknown,
	aliases: TypeAliasIndex,
): string[] {
	const out: string[] = [];
	const visited = new Set<unknown>();

	// Warianty unii. Ta funkcja chodzi po propsach struktury, a union nie ma `structure`
	// tylko `branches` — więc bez tego gałęzie nigdy nie trafiały do modułu pod własnymi
	// nazwami. Analizator nadawał im wtedy zastępcze `XVariant1/3/5`, a że tagi unii są
	// sortowane po nazwie, WARTOŚCI TAGÓW się przesuwały: CPU zapisywał
	// `QueryTag_RadiusQuery = 2`, a shader porównywał z 4. Cichy rozjazd, nie błąd
	// kompilacji. Gałęzie są identyczne (po `expression`) z rozwiązanymi typami scope'a.
	const collectUnionBranches = (node: unknown): void => {
		const branches = (node as { branches?: unknown })?.branches;
		if (!Array.isArray(branches)) return;
		for (const branch of branches) {
			const byNode = branch && typeof branch === "object"
				? aliases.byNode.get(branch)
				: undefined;
			if (byNode) {
				out.push(...byNode);
				continue;
			}
			const expression = (branch as { expression?: unknown })?.expression;
			if (typeof expression !== "string") continue;
			for (const name of aliases.byExpression.get(expression) ?? []) out.push(name);
		}
	};
	const visitValue = (value: unknown): void => {
		// ArkType Types are callable functions, so accept functions too.
		if (!value
			|| (typeof value !== "object" && typeof value !== "function")
			|| visited.has(value)) {
			return;
		}
		visited.add(value);

		// Direct named reference (the parsed field value is the canonical
		// instance the scope resolved, so identity lookup hits).
		try {
			out.push(resolveNamedType(value as ArkType, aliases));
			return;
		} catch {
			// Not a direct named reference: keep inspecting.
		}

		// The parsed node of a named alias (a field's value or an array element
		// is the alias's own node, not its Type wrapper).
		const node = (value as any).internal ?? value;
		const byNode = aliases.byNode.get(node);
		if (byNode) {
			out.push(...byNode);
			return;
		}

		// Arrays: follow the element nodes. ArkType 3 abbreviates long element
		// expressions in the array's own expression (`"...[] == 32"` for an array
		// of a large union), so the expression match below cannot find them.
		const sequence = node?.structure?.sequence ?? node?.inner?.structure?.sequence;
		if (sequence) {
			const inner = sequence.inner ?? sequence;
			const elements = [
				...(inner.prefix ?? []),
				...(inner.defaultables ?? []).map((d: unknown) => (Array.isArray(d) ? d[0] : d)),
				...(inner.optionals ?? []),
				...(inner.variadic ? [inner.variadic] : []),
				...(inner.postfix ?? []),
			];
			if (elements.length > 0) {
				for (const element of elements) visitValue(element);
				return;
			}
		}

		// Arrays of a named type: strip trailing "[]" suffixes and match the
		// element expression against exported names (handles Vec3[], Vec3[][],
		// ...). Fixed-length arrays carry an exact-length suffix
		// ("GameObject[] == 16") that must be dropped before stripping "[]"
		// so named element types still resolve.
		const expression = (value as any).expression;
		if (typeof expression === "string") {
			let stripped = expression.replace(/^(.+\[\])\s*==\s*\d+$/, "$1");
			while (stripped.endsWith("[]")) {
				stripped = stripped.slice(0, -2);
				// A union element is parenthesised inside an array — "(A | B)[]" —
				// because "A | B[]" would parse as "A | (B[])". The alias index keys
				// the union by its bare expression, so the wrapper must come off
				// before the lookup or every array-of-union silently misses and the
				// owning struct degrades to `any` fields.
				const unwrapped = stripped.replace(/^\(([\s\S]*)\)$/, "$1");
				const itemNames = aliases.byExpression.get(stripped)
					?? aliases.byExpression.get(unwrapped);
				if (itemNames) {
					for (const itemName of itemNames) out.push(itemName);
					return;
				}
			}
		}

		// Anonymous inline object: recurse into its parsed fields.
		const internal = (value as any).internal;
		collectUnionBranches(internal ?? value);
		const structure = internal?.structure ?? internal?.inner?.structure;
		const props = structure?.byKey ?? structure?.propsByKey;
		if (props && typeof props === "object") {
			for (const prop of Object.values(props) as Record<string, any>[]) {
				visitValue(prop?.inner?.value ?? prop?.value ?? prop?.inner);
			}
		}
	};

	const internal = (type as any)?.internal;
	collectUnionBranches(internal);
	const structure = internal?.structure ?? internal?.inner?.structure;
	const props = structure?.byKey ?? structure?.propsByKey;
	if (props && typeof props === "object") {
		for (const prop of Object.values(props) as Record<string, any>[]) {
			visitValue(prop?.inner?.value ?? prop?.value ?? prop?.inner);
		}
	}
	return out;
}

/**
 * Exported names written in the root's own string definition. ArkType 3 merges
 * union branches that differ only in a literal (`"A | B"` where A and B differ
 * in `kind`), so the merged branch is no alias's node and `namedReferencesOf`
 * cannot reach A or B. schema-pop rebuilds such unions from the names, which
 * must therefore be in the module.
 */
function rawReferencesOf(name: string, scope: Scope<any>): string[] {
	const aliases = (scope as { aliases?: Record<string, unknown> }).aliases;
	const raw = aliases?.[name] ?? aliases?.[`#${name}`];
	if (typeof raw !== "string") return [];
	const exported = new Set(((scope as any).exportedNames ?? []) as readonly string[]);
	return (raw.match(/[A-Za-z_$][\w$]*/g) ?? []).filter(
		(token) => token !== name && exported.has(token),
	);
}

/**
 * Build a minimal, isolated module for analysis containing only the transitive
 * closure of `roots`.
 *
 * The SchemaAnalyzer resolves named references by matching a field's
 * expression against the module's top-level types, so every referenced type
 * must be present in the module for references to stay named (selective
 * `scope.export(...roots)` inlines them, which the WGSL exporter flattens to
 * u32). Unrelated app types (state schemas, DTOs, rich types like maps) never
 * reach the analyzer, so they cannot break binary plan generation.
 *
 * Roots are supplied as resolved instances, so anonymous buffer types need no
 * scope registration or naming; only their named dependencies are resolved
 * through the scope.
 */
export function exportSurgicalScope(
	roots: readonly SurgicalRoot[],
	scope: Scope<any>,
	aliases: TypeAliasIndex,
): Record<string, unknown> {
	const module: Record<string, unknown> = {};
	const seen = new Set<string>();
	const queue: SurgicalRoot[] = [];
	for (const root of roots) {
		if (seen.has(root.name)) continue;
		seen.add(root.name);
		module[root.name] = root.instance;
		queue.push(root);
	}
	while (queue.length > 0) {
		const root = queue.pop()!;
		for (const refName of [
			...namedReferencesOf(root.instance, aliases),
			...rawReferencesOf(root.name, scope),
		]) {
			if (seen.has(refName)) continue;
			seen.add(refName);
			const instance = (scope as any).resolve(refName);
			module[refName] = instance;
			queue.push({ name: refName, instance });
		}
	}
	return module;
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
	// schema-pop's wgsl vocabulary also carries these u32 builtins, whose
	// meta has wgslBuiltin but no wgslType decoration.
	global_invocation_index: "u32",
	workgroup_index: "u32",
	subgroup_invocation_id: "u32",
	subgroup_size: "u32",
	subgroup_id: "u32",
	num_subgroups: "u32",
};

const LEGAL_BUILTINS: Record<ShaderStage, Record<ShaderDirection, ReadonlySet<string>>> = {
	compute: {
		input: new Set([
			"global_invocation_id",
			"local_invocation_id",
			"local_invocation_index",
			"workgroup_id",
			"num_workgroups",
			"global_invocation_index",
			"workgroup_index",
			"subgroup_invocation_id",
			"subgroup_size",
			"subgroup_id",
			"num_subgroups",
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
	const raw = typeof meta.shaderBuiltin === "string"
		? meta.shaderBuiltin
		: typeof meta.wgslBuiltin === "string"
			? meta.wgslBuiltin
			: typeof meta.description === "string"
				? /^@builtin\(([^)]+)\)$/.exec(meta.description.trim())?.[1] ?? null
				: null;
	// schema-pop's vocabulary key for @builtin(position) is 'builtin_position';
	// WGSL (and Sandblaster's interface model) call the builtin 'position'.
	return raw ? (raw === "builtin_position" ? "position" : raw) : null;
}

function readLocation(meta: Record<string, unknown>): number | null {
	if (typeof meta.shaderLocation === "number") return meta.shaderLocation;
	if (typeof meta.description === "string") {
		const match = /^@location\((\d+)\)/.exec(meta.description.trim());
		if (match) return Number(match[1]);
	}
	return null;
}

/**
 * Kwalifikator interpolacji dopisany do `@location(n)` w metadanych typu.
 *
 * WGSL odrzuca interpolowany `u32`/`i32`, więc każdy varying niosący indeks, tag unii
 * albo flagę MUSI być `flat` — bez tego nie da się przekazać materiału ani objectId
 * między stopniami.
 */
function readInterpolation(meta: Record<string, unknown>): string {
	if (typeof meta.description !== "string") return "";
	const match = /@interpolate\([^)]*\)/.exec(meta.description);
	return match ? ` ${match[0]}` : "";
}

function readShaderType(meta: Record<string, unknown>): string | null {
	if (typeof meta.shaderType === "string") return meta.shaderType;
	if (typeof meta.wgslType === "string") return meta.wgslType;
	if (typeof meta.category === "string" && meta.category.startsWith("shader-type:")) {
		return meta.category.slice("shader-type:".length);
	}
	return null;
}

function readObjectProps(type: ArkType, context: string): Record<string, any> {
	const root = (type as any).internal;
	const structure = root?.structure ?? root?.inner?.structure;
	const props = structure?.byKey ?? structure?.propsByKey;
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
				attribute: `@location(${location})${readInterpolation(meta)}`,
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
