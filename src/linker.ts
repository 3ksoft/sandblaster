import { SchemaAnalyzer } from "@schema-pop/core";
import type {
	LayoutPlan,
	PopSchemaSettingsPartial,
	TypePlan,
} from "@schema-pop/schema";
import type { Scope } from "arktype";
import {
	exportSurgicalScope,
	readComputeParams,
	readShaderInterface,
	resolveNamedType,
	type ShaderInterfaceField,
	type SurgicalRoot,
	type TypeAliasIndex,
} from "./arktype";
import { ComputeHandleImpl } from "./compute";
import { GPU_SHADER_STAGE } from "./gpu";
import { RenderHandleImpl } from "./render";
import { BufferResourceImpl } from "./resource";
import { SamplerResourceImpl, TextureResourceImpl } from "./texture";
import { wgslIdentifierProblem } from "./wgslReserved";
import { identifiersReachable } from "./wgslUse";
import { limitProblems } from "./limits";
import { emitWgsl, emitWgslHelpers } from "./wgslEmit";
import { WgslLayout } from "./wgslLayout";
import { emitFieldAccessors } from "./accessors";
import type {
	AnyBufferResource,
	AnyComputeHandle,
	AnyRenderHandle,
	AnySamplerResource,
	AnyTextureResource,
	ArkType,
	ExplicitBufferResourceUse,
	ExplicitSamplerResourceUse,
	ExplicitTextureResourceUse,
	LinkedBindingManifest,
	LinkedComputeProgram,
	LinkedComputeProgramManifest,
	LinkedProgram,
	LinkedRenderProgram,
	LinkedRenderProgramManifest,
	LinkLimits,
	ShaderResources,
	WorkgroupSize,
} from "./types";

export interface LinkerOptions {
	schema?: PopSchemaSettingsPartial | undefined;
	limits?: LinkLimits | undefined;
	compactGroups?: boolean | undefined;
}

interface NormalizedUseBase {
	name: string;
	group: number;
	binding: number;
}

interface NormalizedBufferUse extends NormalizedUseBase {
	kind: "buffer";
	resource: BufferResourceImpl<any>;
	buffer: GPUBufferBindingLayout;
	resourceBinding?: Omit<GPUBufferBinding, "buffer">;
	typeName: string;
	representation: "packed" | "native";
}

interface NormalizedTextureUse extends NormalizedUseBase {
	kind: "texture";
	resource: TextureResourceImpl;
	texture?: GPUTextureBindingLayout;
	storageTexture?: GPUStorageTextureBindingLayout;
	textureView?: GPUTextureViewDescriptor;
}

interface NormalizedSamplerUse extends NormalizedUseBase {
	kind: "sampler";
	resource: SamplerResourceImpl;
	sampler: GPUSamplerBindingLayout;
}

type NormalizedUse = NormalizedBufferUse | NormalizedTextureUse | NormalizedSamplerUse;
type NormalizedUseWithoutBinding =
	| Omit<NormalizedBufferUse, "binding" | "typeName">
	| Omit<NormalizedTextureUse, "binding">
	| Omit<NormalizedSamplerUse, "binding">;


export function normalizeWorkgroupSize(
	size: WorkgroupSize,
): readonly [number, number, number] {
	const normalized: readonly [number, number, number] = typeof size === "number"
		? [size, 1, 1]
		: [size[0], size[1] ?? 1, size[2] ?? 1];
	for (const value of normalized) {
		if (!Number.isInteger(value) || value <= 0) {
			throw new Error(
				`workgroupSize must contain positive integers, got [${normalized.join(", ")}].`,
			);
		}
	}
	return normalized;
}

function assertIdentifier(value: string, context: string): void {
	const problem = wgslIdentifierProblem(value);
	if (problem) throw new Error(`${context} '${value}' ${problem}; rename it.`);
}

/** Nazwy typów i pól structów z planu trafiają do WGSL wprost, więc muszą być identyfikatorami. */
function assertPlanIdentifiers(plan: LayoutPlan, label: string): void {
	const fields = (owner: string, list: readonly { name: string; type: unknown }[]): void => {
		for (const field of list) {
			assertIdentifier(field.name, `Field of '${owner}' in '${label}'`);
			const inline = field.type as { kind?: string; fields?: { name: string; type: unknown }[] };
			if (inline.kind === "inlineStruct" && inline.fields) fields(`${owner}.${field.name}`, inline.fields);
		}
	};
	for (const type of plan.types) {
		assertIdentifier(type.name, `Type in '${label}'`);
		if (type.kind === "struct") fields(type.name, type.fields);
	}
}

function normalizeResourceUse(
	name: string,
	value: AnyBufferResource | AnyTextureResource | AnySamplerResource
		| ExplicitBufferResourceUse | ExplicitTextureResourceUse | ExplicitSamplerResourceUse,
): NormalizedUseWithoutBinding {
	assertIdentifier(name, "Resource name");
	const direct = "kind" in value;
	const explicit = direct ? undefined : value;
	const resource = (direct ? value : explicit!.resource) as
		| BufferResourceImpl<any>
		| TextureResourceImpl
		| SamplerResourceImpl;
	const group = explicit?.group ?? 0;
	if (!Number.isInteger(group) || group < 0) {
		throw new Error(`Bind group must be a non-negative integer, got ${group}.`);
	}
	if (resource.kind === "buffer") {
		const use = explicit as ExplicitBufferResourceUse | undefined;
		return {
			kind: "buffer",
			name,
			resource,
			group,
			buffer: { type: "storage", ...(use?.buffer ?? {}) },
			representation: resource.representation,
			...((use?.offset !== undefined || use?.size !== undefined)
				? {
					resourceBinding: {
						...(use.offset !== undefined ? { offset: use.offset } : {}),
						...(use.size !== undefined ? { size: use.size } : {}),
					},
				} : {}),
		};
	}
	if (resource.kind === "texture") {
		const use = explicit as ExplicitTextureResourceUse | undefined;
		const requested = use?.texture;
		const storageTexture = requested && "storageTexture" in requested
			? requested.storageTexture
			: undefined;
		return {
			kind: "texture",
			name,
			resource,
			group,
			...(storageTexture
				? { storageTexture }
				: { texture: { sampleType: "float", ...(requested ?? {}) } as GPUTextureBindingLayout }),
			...(use?.view !== undefined ? { textureView: use.view } : {}),
		};
	}
	const use = explicit as ExplicitSamplerResourceUse | undefined;
	return {
		kind: "sampler",
		name,
		resource,
		group,
		sampler: { type: "filtering", ...(use?.sampler ?? {}) },
	};
}

function normalizeResources(
	resources: ShaderResources,
	aliases: TypeAliasIndex,
	compactGroups = false,
): NormalizedUse[] {
	const rawUses = Object.entries(resources).map(([name, rawUse]) =>
		normalizeResourceUse(name, rawUse as any)
	);
	if (compactGroups && rawUses.length > 0) {
		const uniqueGroups = [...new Set(rawUses.map((use) => use.group))].sort((a, b) => a - b);
		const remap = new Map(uniqueGroups.map((group, index) => [group, index]));
		for (const use of rawUses) use.group = remap.get(use.group)!;
	}
	const normalized: NormalizedUse[] = [];
	const nextBindingByGroup = new Map<number, number>();
	for (const use of rawUses) {
		const binding = nextBindingByGroup.get(use.group) ?? 0;
		nextBindingByGroup.set(use.group, binding + 1);
		if (use.kind === "buffer") {
			normalized.push({
				...use,
				binding,
				typeName: use.resource.typeName
					?? resolveNamedType(
						requireDefinition(use.resource.type, `Resource '${use.name}'`),
						aliases,
					),
			});
		} else {
			normalized.push({ ...use, binding } as NormalizedUse);
		}
	}
	return normalized;
}

/**
 * Linking reads the original definition. Resources and programs rebuilt from a
 * linked artifact deliberately carry none, since their physical layout is
 * already decided — relinking them is a caller mistake, not a fallback.
 */
function requireDefinition<D>(definition: D | undefined, context: string): D {
	if (definition === undefined) {
		throw new Error(
			`${context} was created from a linked artifact and carries no definition, so it cannot be linked again.`,
		);
	}
	return definition;
}

/**
 * Pick the plan whose packing layout matches a resource use. Packed uses are
 * declared as codec words sized by the packed plan; native uses as the struct
 * emitted by the native (unpacked) plan. Falls back to the other plan so a
 * type declared in only one plan still resolves.
 */
function planForUse(
	use: NormalizedBufferUse,
	typesPlan: LayoutPlan | null,
	helpersPlan: LayoutPlan | null,
): LayoutPlan | null {
	const primary = use.representation === "packed" ? helpersPlan : typesPlan;
	return primary ?? (use.representation === "packed" ? typesPlan : helpersPlan);
}

function layoutForUse(
	use: NormalizedBufferUse,
	typesPlan: LayoutPlan | null,
	helpersPlan: LayoutPlan | null,
): { layout: WgslLayout; type: TypePlan } {
	const plan = planForUse(use, typesPlan, helpersPlan);
	const type = plan?.types.find((candidate) => candidate.name === use.typeName);
	if (!plan || !type) throw new Error(`Type '${use.typeName}' was not emitted into the shader plan.`);
	return { layout: new WgslLayout(plan), type };
}

const isWritable = (use: NormalizedBufferUse): boolean => use.buffer.type === "storage";

/** WGSL type of one element of the buffer, as its binding declares it. */
function elementTypeOf(
	use: NormalizedBufferUse,
	typesPlan: LayoutPlan | null,
	helpersPlan: LayoutPlan | null,
): string {
	const { layout, type } = layoutForUse(use, typesPlan, helpersPlan);
	return use.representation === "native" ? type.name : layout.packedElementType(type, isWritable(use));
}

/** Buffers the chosen representation can't express: the shader would silently see other data than the CPU. */
function assertRepresentable(
	uses: NormalizedUse[],
	typesPlan: LayoutPlan | null,
	helpersPlan: LayoutPlan | null,
	label: string,
): void {
	for (const use of uses) {
		if (use.kind !== "buffer") continue;
		const { layout, type } = layoutForUse(use, typesPlan, helpersPlan);
		const where = `Buffer '${use.name}' in '${label}'`;
		if (use.representation === "native") {
			const mismatch = layout.nativeMismatch(type);
			if (!mismatch) continue;
			throw new Error(`${where} can't be bound as a native struct: ${mismatch}. Use representation: "packed", or fields that fill whole words.`);
		}
		const narrow = isWritable(use) && layout.hasAtomics(type) ? layout.narrowValue(type) : null;
		if (!narrow) continue;
		throw new Error(
			`${where} is packed and has atomics, but ${narrow} is narrower than a word. ` +
			"Writing it could undo another invocation's write to the same word; make it a u32, i32 or f32.",
		);
	}
}

function emitResourceDeclarations(
	uses: NormalizedUse[],
	typesPlan: LayoutPlan | null,
	helpersPlan: LayoutPlan | null,
): string {
	return uses.map((use) => {
		if (use.kind === "sampler") {
			return `@group(${use.group}) @binding(${use.binding}) var ${use.name}: ${use.sampler.type === "comparison" ? "sampler_comparison" : "sampler"};`;
		}
		if (use.kind === "texture") {
			return `@group(${use.group}) @binding(${use.binding}) var ${use.name}: ${textureWgslType(use)};`;
		}
		const itemType = elementTypeOf(use, typesPlan, helpersPlan);
		const count = use.resource.descriptor.count ?? 1;
		// Uniform nie może mieć tablicy bez rozmiaru; storage dostaje runtime-sized.
		const wgslType = count === 1 ? itemType : use.buffer.type === "uniform" ? `array<${itemType}, ${count}>` : `array<${itemType}>`;
		if (use.buffer.type === "uniform") {
			return `@group(${use.group}) @binding(${use.binding}) var<uniform> ${use.name}: ${wgslType};`;
		}
		const access = use.buffer.type === "read-only-storage" ? "read" : "read_write";
		return `@group(${use.group}) @binding(${use.binding}) var<storage, ${access}> ${use.name}: ${wgslType};`;
	}).join("\n");
}

function textureWgslType(use: NormalizedTextureUse): string {
	if (use.storageTexture) {
		const dimension = use.storageTexture.viewDimension ?? "2d";
		const access = use.storageTexture.access === "read-only"
			? "read"
			: use.storageTexture.access === "read-write" ? "read_write" : "write";
		return `texture_storage_${dimension.replace("-", "_")}<${use.storageTexture.format}, ${access}>`;
	}
	const layout = use.texture!;
	const dimension = layout.viewDimension ?? "2d";
	if (layout.sampleType === "depth") {
		return layout.multisampled
			? "texture_depth_multisampled_2d"
			: `texture_depth_${dimension.replace("-", "_")}`;
	}
	const scalar = layout.sampleType === "sint" ? "i32" : layout.sampleType === "uint" ? "u32" : "f32";
	return layout.multisampled
		? `texture_multisampled_2d<${scalar}>`
		: `texture_${dimension.replace("-", "_")}<${scalar}>`;
}

/** Akcesory pól bindingów wołane w `code` (patrz accessors.ts). */
function emitBindingAccessors(
	uses: NormalizedUse[],
	typesPlan: LayoutPlan | null,
	helpersPlan: LayoutPlan | null,
	helpersSource: string,
	code: string,
): string {
	return uses
		.filter((use): use is NormalizedBufferUse => use.kind === "buffer")
		// Unia native bez `codecs` jest tylko w planie typów; akcesory, które wołałyby nieistniejące
		// pack/unpack, odpadają w emitFieldAccessors.
		.map((use) => emitFieldAccessors([{
			name: use.name,
			typeName: use.typeName,
			indexed: (use.resource.descriptor.count ?? 1) !== 1,
			writable: isWritable(use),
			packed: use.representation === "packed",
		}], planForUse(use, typesPlan, helpersPlan), code, helpersSource))
		.filter((source) => source.length > 0)
		.join("\n\n");
}

function buildBindingManifest(
	uses: NormalizedUse[],
	typesPlan: LayoutPlan | null,
	helpersPlan: LayoutPlan | null,
	visibilityOf: (name: string) => GPUShaderStageFlags,
): LinkedBindingManifest[] {
	return uses.map((use) => {
		const visibility = visibilityOf(use.name);
		if (use.kind === "sampler") {
			return {
				kind: "sampler",
				name: use.name,
				resourceId: use.resource.id,
				group: use.group,
				binding: use.binding,
				sampler: use.sampler,
				visibility,
			};
		}
		if (use.kind === "texture") {
			return {
				kind: "texture",
				name: use.name,
				resourceId: use.resource.id,
				group: use.group,
				binding: use.binding,
				...(use.texture ? { texture: use.texture } : {}),
				...(use.storageTexture ? { storageTexture: use.storageTexture } : {}),
				...(use.textureView ? { textureView: use.textureView } : {}),
				visibility,
			};
		}
		const itemType = elementTypeOf(use, typesPlan, helpersPlan);
		const count = use.resource.descriptor.count ?? 1;
		return {
			kind: "buffer",
			name: use.name,
			resourceId: use.resource.id,
			resourceType: use.typeName,
			group: use.group,
			binding: use.binding,
			buffer: use.buffer,
			...(use.resourceBinding ? { resourceBinding: use.resourceBinding } : {}),
			wgslType: count === 1 ? itemType : `array<${itemType}>`,
			representation: use.representation,
			visibility,
		};
	});
}

function emitParams(fields: ShaderInterfaceField[]): string {
	for (const field of fields) assertIdentifier(field.name, "Shader parameter");
	return fields
		.map((field) => `\t${field.attribute} ${field.name}: ${field.wgslType}`)
		.join(",\n");
}

function emitOutputStruct(name: string, fields: ShaderInterfaceField[]): string {
	if (fields.length === 0) return "";
	for (const field of fields) assertIdentifier(field.name, `Field of shader output '${name}'`);
	return [
		`struct ${name} {`,
		...fields.map((field) => `\t${field.attribute} ${field.name}: ${field.wgslType},`),
		`}`,
	].join("\n");
}

function indentBody(code: string): string {
	return code
		.split("\n")
		.map((line) => line.length > 0 ? `\t${line}` : line)
		.join("\n");
}

function emitStageFunction(options: {
	stage: "vertex" | "fragment";
	entryPoint: string;
	params: ShaderInterfaceField[];
	returns: ShaderInterfaceField[];
	outputStruct?: string;
	code: string;
}): string {
	assertIdentifier(options.entryPoint, `${options.stage} entry point`);
	const paramsSource = emitParams(options.params);
	const returnSource = options.outputStruct ? ` -> ${options.outputStruct}` : "";
	const body: string[] = [];
	if (options.outputStruct) body.push(`\tvar out: ${options.outputStruct};`);
	const userCode = indentBody(options.code);
	if (userCode.length > 0) body.push(userCode);
	if (options.outputStruct) body.push("\treturn out;");
	return [
		`@${options.stage}`,
		`fn ${options.entryPoint}(${paramsSource ? `\n${paramsSource}\n` : ""})${returnSource} {`,
		...body,
		`}`,
	].join("\n");
}

function validateRenderInterface(
	vertexOutputs: ShaderInterfaceField[],
	fragmentInputs: ShaderInterfaceField[],
): void {
	if (!vertexOutputs.some((field) => field.builtin === "position")) {
		throw new Error("Vertex returns must contain @builtin(position).");
	}
	const vertexLocations = new Map(
		vertexOutputs
			.filter((field) => field.location !== undefined)
			.map((field) => [field.location!, field.wgslType]),
	);
	for (const input of fragmentInputs) {
		if (input.location === undefined) continue;
		const outputType = vertexLocations.get(input.location);
		if (!outputType) {
			throw new Error(`Fragment @location(${input.location}) has no matching vertex output.`);
		}
		if (outputType !== input.wgslType) {
			throw new Error(
				`Fragment @location(${input.location}) expects ${input.wgslType}, but vertex outputs ${outputType}.`,
			);
		}
	}
}

/**
 * Keep only the transitive TypePlan closure of the requested roots. The
 * reconstructed surgical scope may still carry base vocabulary aliases
 * (vec3f, mat4x4f, ...); they are referenced by name only in predeclared
 * WGSL and do not need struct emission.
 */
export function prunePlan(plan: LayoutPlan, typeRoots: readonly string[]): LayoutPlan {
	const byName = new Map(plan.types.map((type) => [type.name, type]));
	const selected = new Set<string>();
	const visitValue = (value: unknown): void => {
		if (!value || typeof value !== "object") return;
		if (Array.isArray(value)) {
			for (const item of value) visitValue(item);
			return;
		}
		const record = value as Record<string, unknown>;
		if (record.kind === "reference" && typeof record.name === "string") {
			visitType(record.name);
		}
		for (const child of Object.values(record)) visitValue(child);
	};
	const visitType = (name: string): void => {
		if (selected.has(name)) return;
		const type = byName.get(name);
		if (!type) {
			throw new Error(`Schema type '${name}' was not found in the surgical scope.`);
		}
		selected.add(name);
		visitValue(type);
	};
	for (const root of typeRoots) visitType(root);
	// Enum tagu unii (`ConstraintTag` dla unii `Constraint`) jest w planie typem
	// syntetycznym i NIC go nie referuje przez `kind: "reference"` — union trzyma tylko
	// `tagType: "u8"`. Bez tego wyjątku przycinanie wyrzuca go z planu, a wyeksportowany
	// WGSL odwołuje się do `ConstraintTag_DistanceConstraint`, którego nikt nie zadeklarował.
	for (const type of plan.types) {
		if (type.kind !== "union" || !selected.has(type.name)) continue;
		const tag = byName.get(`${type.name}Tag`);
		if (tag && (tag as { synthetic?: boolean }).synthetic) selected.add(tag.name);
	}
	return {
		...plan,
		types: plan.types.filter((type) => selected.has(type.name)),
	};
}

export class ShaderLinker {
	private readonly nameCache = new Map<object, string>();
	private nameCounter = 0;

	constructor(
		private readonly scope: Scope<any>,
		private readonly aliases: TypeAliasIndex,
		private readonly options: LinkerOptions = {},
	) {}

	/**
	 * Resolve the schema root name for a declared shader type or codec. Named
	 * scope types pass through; anonymous types get a per-link internal key
	 * (`_type_<n>`), only used as the plan/WGSL identifier.
	 */
	private nameFor(type: ArkType): string {
		const existing = this.nameCache.get(type as object);
		if (existing) return existing;
		let name: string;
		try {
			name = resolveNamedType(type, this.aliases);
		} catch {
			name = `_type_${this.nameCounter++}`;
		}
		this.nameCache.set(type as object, name);
		return name;
	}

	/**
	 * Partition the program's schema roots (buffer uses plus declared types
	 * and codecs) into native and packed sets, as name+instance pairs.
	 */
	private collectRoots(
		uses: NormalizedUse[],
		declaredTypes: readonly ArkType[],
		codecTypes: readonly ArkType[],
	): {
		nativeRoots: SurgicalRoot[];
		packedRoots: SurgicalRoot[];
		allTypeRoots: string[];
	} {
		const declaredRoots = declaredTypes.map((type) => ({
			name: this.nameFor(type),
			instance: type,
		}));
		const codecRoots = codecTypes.map((type) => ({
			name: this.nameFor(type),
			instance: type,
		}));
		const bufferUses = uses.filter((use): use is NormalizedBufferUse => use.kind === "buffer");
		const useRoots = bufferUses.map((use) => ({
			name: use.typeName,
			instance: requireDefinition(use.resource.type, `Buffer '${use.typeName}'`),
		}));
		const byName = new Map<string, SurgicalRoot>(
			[...useRoots, ...declaredRoots, ...codecRoots].map((root) => [root.name, root]),
		);
		const nativeRoots = [...new Set([
			...bufferUses.filter((use) => use.representation === "native").map((use) => use.typeName),
			...declaredRoots.map((root) => root.name),
		])].map((name) => byName.get(name)!);
		const packedRoots = [...new Set([
			...bufferUses.filter((use) => use.representation === "packed").map((use) => use.typeName),
			...codecRoots.map((root) => root.name),
		])].map((name) => byName.get(name)!);
		return {
			nativeRoots,
			packedRoots,
			allTypeRoots: [...new Set(
				[...nativeRoots, ...packedRoots].map((root) => root.name),
			)],
		};
	}

	link(
		computePrograms: readonly ComputeHandleImpl<any, any>[],
		renderPrograms: readonly RenderHandleImpl<any, any, any, any, any>[],
	): { programs: readonly LinkedProgram[] } {
		const programs: LinkedProgram[] = [
			...computePrograms.map((program) => this.linkComputeProgram(program)),
			...renderPrograms.map((program) => this.linkRenderProgram(program)),
		];
		programs.sort((a, b) => a.manifest.id - b.manifest.id);
		const problems = limitProblems(programs, this.options.limits ?? {});
		if (problems.length > 0) {
			throw new Error(`Linked programs exceed the requested limits:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
		}
		return { programs };
	}

	/**
	 * Analyze an isolated scope containing only the transitive closure of
	 * `roots`, imported into the base sandblaster vocabulary. Unrelated app
	 * types never reach the SchemaAnalyzer, so rich types (maps, DTOs, state
	 * schemas) cannot break binary plan generation. Roots are supplied as
	 * resolved instances, so anonymous buffer types need no scope
	 * registration.
	 */
	/**
	 * Plany typów i helperów JEDNEGO shadera, policzone z jednej analizy.
	 *
	 * Wcześniej były to dwie niezależne analizy dwóch różnych modułów, a nazwy typów
	 * syntetycznych (enum dyskryminanta `kind`) zależą od zawartości modułu: ten sam enum
	 * wychodził raz jako `DistanceConstraintKind`, raz jako `Kind3`. Wygenerowany codec
	 * wołał więc nazwę, której sekcja typów w tym samym module nie deklarowała.
	 *
	 * Skoro oba plany używają już tego samego `autoPack`, analiza jest identyczna —
	 * różnią się wyłącznie tym, do czego są przycięte.
	 */
	private buildProgramPlans(
		nativeRoots: SurgicalRoot[],
		packedRoots: SurgicalRoot[],
		label: string,
	): {
		typesPlan: LayoutPlan | null;
		helpersPlan: LayoutPlan | null;
		module: Record<string, unknown>;
	} {
		const all = [...nativeRoots, ...packedRoots];
		const autoPack = this.options.schema?.autoPack ?? false;
		const { plan, module } = this.buildSurgicalPlan(all, label, autoPack);
		if (!plan) return { typesPlan: null, helpersPlan: null, module };
		return {
			typesPlan: plan,
			helpersPlan: packedRoots.length > 0
				? prunePlan(plan, packedRoots.map((root) => root.name))
				: null,
			module,
		};
	}

	private buildSurgicalPlan(
		roots: SurgicalRoot[],
		label: string,
		autoPack: boolean,
	): { plan: LayoutPlan | null; module: Record<string, unknown> } {
		const module = exportSurgicalScope(roots, this.scope, this.aliases);
		if (roots.length === 0) return { plan: null, module };
		const result = new SchemaAnalyzer().analyze(module as any, {
			...this.options.schema,
			schemaName: this.options.schema?.schemaName ?? label,
			layout: "std430",
			autoPack,
		});
		if (result.errors?.length) {
			throw new Error(`Schema analysis failed for '${label}': ${result.errors.join("; ")}`);
		}
		const plan = prunePlan(result.plan, roots.map((root) => root.name));
		assertPlanIdentifiers(plan, label);
		return { plan, module };
	}

	private linkComputeProgram(
		handle: ComputeHandleImpl<any, any>,
	): LinkedComputeProgram {
		const descriptor = requireDefinition(handle.descriptor, `Compute program ${handle.id}`);
		const uses = normalizeResources(
			descriptor.resources ?? {},
			this.aliases,
			this.options.compactGroups,
		);

		// Collect native vs packed roots separately: native types are emitted
		// as structs; packed types additionally get bitpacked pack/unpack
		// helpers sized by their packed layout. Roots carry resolved instances
		// so anonymous buffer types work without scope registration.
		const { nativeRoots, packedRoots, allTypeRoots } = this.collectRoots(
			uses,
			descriptor.types ?? [],
			descriptor.codecs ?? [],
		);
		const label = descriptor.label ?? `compute-${handle.id}`;

		// autoPack opisuje layout PAMIĘCI, w której bufory już leżą, więc nie może
		// być tu zahardkodowany — inaczej typy zagnieżdżone (np. union emitowany
		// jako `array<u32,N>`) dostają inny rozmiar niż ten, którym zapisał je CPU,
		// i binding nie zgadza się z buforem.
		const { typesPlan, helpersPlan, module: typesModule } = this.buildProgramPlans(
			nativeRoots,
			packedRoots,
			label,
		);

		assertRepresentable(uses, typesPlan, helpersPlan, label);
		const typesSource = typesPlan
			? emitWgsl(typesPlan).types
			: "";
		const emittedHelpers = helpersPlan ? emitWgslHelpers(helpersPlan) : null;
		const declarations = emitResourceDeclarations(uses, typesPlan, helpersPlan);
		const programCode = [...(descriptor.includes ?? []), descriptor.compute.code].join("\n");
		const accessors = emitBindingAccessors(
			uses,
			typesPlan,
			helpersPlan,
			emittedHelpers?.all ?? "",
			programCode,
		);
		const helpersSource = emittedHelpers
			? emittedHelpers.onlyUsedIn(`${programCode}\n${accessors}`)
			: "";
		const params = readComputeParams(descriptor.compute.params);
		const paramsSource = emitParams(params);
		const entryPoint = descriptor.compute.entryPoint ?? "main";
		assertIdentifier(entryPoint, "Entry point");
		const [x, y, z] = normalizeWorkgroupSize(descriptor.compute.workgroupSize);
		const source = [
			"// Generated by Sandblaster",
			typesSource.trim(),
			helpersSource.trim(),
			declarations,
			accessors,
			...(descriptor.includes ?? []),
			"@compute",
			`@workgroup_size(${x}, ${y}, ${z})`,
			`fn ${entryPoint}(${paramsSource ? `\n${paramsSource}\n` : ""}) {`,
			indentBody(descriptor.compute.code),
			"}",
		].filter((part) => part.length > 0).join("\n\n") + "\n";
		const manifest: LinkedComputeProgramManifest = {
			kind: "compute",
			id: handle.id,
			label,
			entryPoint,
			workgroupSize: [x, y, z],
			bindings: buildBindingManifest(uses, typesPlan, helpersPlan, () => GPU_SHADER_STAGE.COMPUTE),
			groups: [...new Set(uses.map((use) => use.group))].sort((a, b) => a - b),
			typeRoots: allTypeRoots,
		};
		const pipeline = {
			...(descriptor.label !== undefined ? { label: descriptor.label } : {}),
			...(descriptor.compute.constants !== undefined
				? { constants: { ...descriptor.compute.constants } }
				: {}),
		};
		handle._link(source, manifest);
		return {
			kind: "compute",
			label,
			handle: handle as AnyComputeHandle,
			manifest,
			source,
			pipeline,
			plan: typesPlan ?? helpersPlan,
			module: typesModule,
		};
	}

	private linkRenderProgram(
		handle: RenderHandleImpl<any, any, any, any, any>,
	): LinkedRenderProgram {
		const descriptor = requireDefinition(handle.descriptor, `Render program ${handle.id}`);
		const uses = normalizeResources(
			descriptor.resources ?? {},
			this.aliases,
			this.options.compactGroups,
		);

		const { nativeRoots, packedRoots, allTypeRoots } = this.collectRoots(
			uses,
			descriptor.types ?? [],
			descriptor.codecs ?? [],
		);
		const label = descriptor.label ?? `render-${handle.id}`;

		// autoPack opisuje layout PAMIĘCI, w której bufory już leżą, więc nie może
		// być tu zahardkodowany — inaczej typy zagnieżdżone (np. union emitowany
		// jako `array<u32,N>`) dostają inny rozmiar niż ten, którym zapisał je CPU,
		// i binding nie zgadza się z buforem.
		const { typesPlan, helpersPlan, module: typesModule } = this.buildProgramPlans(
			nativeRoots,
			packedRoots,
			label,
		);

		assertRepresentable(uses, typesPlan, helpersPlan, label);
		const typesSource = typesPlan
			? emitWgsl(typesPlan).types
			: "";
		const emittedHelpers = helpersPlan ? emitWgslHelpers(helpersPlan) : null;
		const declarations = emitResourceDeclarations(uses, typesPlan, helpersPlan);
		const programCode = [
			...(descriptor.includes ?? []),
			descriptor.vertex.code,
			descriptor.fragment?.code ?? "",
		].join("\n");
		const accessors = emitBindingAccessors(
			uses,
			typesPlan,
			helpersPlan,
			emittedHelpers?.all ?? "",
			programCode,
		);
		const helpersSource = emittedHelpers
			? emittedHelpers.onlyUsedIn(`${programCode}\n${accessors}`)
			: "";

		const vertexEntryPoint = descriptor.vertex.entryPoint ?? "vertexMain";
		const vertexParams = readShaderInterface(
			descriptor.vertex.params,
			"vertex",
			"input",
			"Vertex params",
		);
		const vertexReturns = readShaderInterface(
			descriptor.vertex.returns,
			"vertex",
			"output",
			"Vertex returns",
		);
		const vertexOutputStruct = vertexReturns.length > 0
			? `_sandblaster_vertex_output_${handle.id}`
			: undefined;

		let fragmentEntryPoint: string | undefined;
		let fragmentParams: ShaderInterfaceField[] = [];
		let fragmentReturns: ShaderInterfaceField[] = [];
		let fragmentOutputStruct: string | undefined;
		if (descriptor.fragment) {
			fragmentEntryPoint = descriptor.fragment.entryPoint ?? "fragmentMain";
			fragmentParams = readShaderInterface(
				descriptor.fragment.params,
				"fragment",
				"input",
				"Fragment params",
			);
			fragmentReturns = readShaderInterface(
				descriptor.fragment.returns,
				"fragment",
				"output",
				"Fragment returns",
			);
			fragmentOutputStruct = fragmentReturns.length > 0
				? `_sandblaster_fragment_output_${handle.id}`
				: undefined;
		}
		validateRenderInterface(vertexReturns, fragmentParams);

		const sourceParts = [
			"// Generated by Sandblaster",
			typesSource.trim(),
			helpersSource.trim(),
			declarations,
			accessors,
			...(descriptor.includes ?? []),
			vertexOutputStruct ? emitOutputStruct(vertexOutputStruct, vertexReturns) : "",
			fragmentOutputStruct ? emitOutputStruct(fragmentOutputStruct, fragmentReturns) : "",
			emitStageFunction({
				stage: "vertex",
				entryPoint: vertexEntryPoint,
				params: vertexParams,
				returns: vertexReturns,
				...(vertexOutputStruct ? { outputStruct: vertexOutputStruct } : {}),
				code: descriptor.vertex.code,
			}),
		];
		if (descriptor.fragment && fragmentEntryPoint) {
			sourceParts.push(emitStageFunction({
				stage: "fragment",
				entryPoint: fragmentEntryPoint,
				params: fragmentParams,
				returns: fragmentReturns,
				...(fragmentOutputStruct ? { outputStruct: fragmentOutputStruct } : {}),
				code: descriptor.fragment.code,
			}));
		}
		const source = sourceParts.filter((part) => part.length > 0).join("\n\n") + "\n";
		// Binding nieużywany w żadnym etapie zostaje w layoucie z widocznością 0: nie zajmuje limitu,
		// a grupa bindingów i nadpisywanie zasobów działają bez wyjątków.
		const reachedFrom = identifiersReachable(source);
		const inVertex = reachedFrom(vertexEntryPoint);
		const inFragment = fragmentEntryPoint ? reachedFrom(fragmentEntryPoint) : undefined;
		const visibilityOf = (name: string): GPUShaderStageFlags =>
			(inVertex.has(name) ? GPU_SHADER_STAGE.VERTEX : 0) |
			(inFragment?.has(name) ? GPU_SHADER_STAGE.FRAGMENT : 0);
		const manifest: LinkedRenderProgramManifest = {
			kind: "render",
			id: handle.id,
			label,
			vertex: {
				entryPoint: vertexEntryPoint,
				...(vertexOutputStruct ? { outputStruct: vertexOutputStruct } : {}),
			},
			...(descriptor.fragment && fragmentEntryPoint
				? {
					fragment: {
						entryPoint: fragmentEntryPoint,
						...(fragmentOutputStruct ? { outputStruct: fragmentOutputStruct } : {}),
					},
				} : {}),
			bindings: buildBindingManifest(uses, typesPlan, helpersPlan, visibilityOf),
			groups: [...new Set(uses.map((use) => use.group))].sort((a, b) => a - b),
			typeRoots: allTypeRoots,
		};
		const pipeline = {
			...(descriptor.label !== undefined ? { label: descriptor.label } : {}),
			vertex: {
				...(descriptor.vertex.constants !== undefined
					? { constants: { ...descriptor.vertex.constants } }
					: {}),
				...(descriptor.vertex.buffers !== undefined
					? {
						buffers: Array.from(descriptor.vertex.buffers, (buffer) =>
							buffer
								? { ...buffer, attributes: Array.from(buffer.attributes) }
								: null
						),
					}
					: {}),
			},
			...(descriptor.fragment
				? {
					fragment: {
						targets: Array.from(descriptor.fragment.targets, (target) => target ?? null),
						...(descriptor.fragment.constants !== undefined
							? { constants: { ...descriptor.fragment.constants } }
							: {}),
					},
				}
				: {}),
			...(descriptor.primitive !== undefined ? { primitive: descriptor.primitive } : {}),
			...(descriptor.depthStencil !== undefined
				? { depthStencil: descriptor.depthStencil }
				: {}),
			...(descriptor.multisample !== undefined
				? { multisample: descriptor.multisample }
				: {}),
		};
		handle._link(source, manifest);
		return {
			kind: "render",
			label,
			handle: handle as AnyRenderHandle,
			manifest,
			source,
			pipeline,
			plan: typesPlan ?? helpersPlan,
			module: typesModule,
		};
	}
}
