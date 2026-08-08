import { SchemaAnalyzer } from "@schema-pop/core";
import { exportPlan } from "@schema-pop/exporter";
import type {
	LayoutPlan,
	PopSchemaSettingsPartial,
	TypePlan,
} from "@schema-pop/schema";
import type { Scope } from "arktype";	import {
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
import { BufferResourceImpl } from "./resource";	import type {
	AnyBufferResource,
	AnyComputeHandle,
	AnyRenderHandle,
	ArkType,
	ExplicitBufferResourceUse,
	LinkedBindingManifest,
	LinkedComputeProgram,
	LinkedComputeProgramManifest,
	LinkedProgram,
	LinkedRenderProgram,
	LinkedRenderProgramManifest,
	ShaderResources,
	WorkgroupSize,
} from "./types";

export interface LinkerOptions {
	schema?: PopSchemaSettingsPartial | undefined;
}

interface NormalizedUse {
	name: string;
	resource: BufferResourceImpl<any>;
	group: number;
	binding: number;
	buffer: GPUBufferBindingLayout;
	resourceBinding?: Omit<GPUBufferBinding, "buffer">;
	typeName: string;
	representation: "packed" | "native";
}

const WGSL_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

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
	if (!WGSL_IDENTIFIER.test(value)) {
		throw new Error(`${context} '${value}' is not a valid WGSL identifier.`);
	}
}

function hasAtomics(
	type: TypePlan,
	types: Map<string, TypePlan>,
	visited = new Set<string>(),
): boolean {
	if (visited.has(type.name)) return false;
	visited.add(type.name);

	const fieldHasAtomics = (field: any): boolean => {
		if (field?.atomic) return true;
		if (field?.kind === "reference") {
			const referenced = types.get(field.name);
			return referenced ? hasAtomics(referenced, types, visited) : false;
		}
		if (field?.kind === "array") return fieldHasAtomics(field.item);
		if (field?.kind === "optional") return fieldHasAtomics(field.inner);
		return false;
	};

	if (type.kind === "struct") {
		return type.fields.some((field) => fieldHasAtomics(field.type));
	}
	if (type.kind === "alias") return fieldHasAtomics(type.type);
	return false;
}

function wordCount(type: TypePlan): number {
	return Math.max(1, Math.ceil((type.paddedSize ?? type.size ?? 4) / 4));
}

function getStorageItemType(
	type: TypePlan,
	types: Map<string, TypePlan>,
): string {
	if (type.kind === "enum" || type.kind === "union") return type.name;
	if (type.kind === "struct" && hasAtomics(type, types)) return type.name;
	const words = wordCount(type);
	return words === 1 ? "u32" : `array<u32, ${words}>`;
}

function normalizeResourceUse(
	name: string,
	value: AnyBufferResource | ExplicitBufferResourceUse,
): Omit<NormalizedUse, "binding" | "typeName"> {
	assertIdentifier(name, "Resource name");
	const explicit = "kind" in value && value.kind === "buffer"
		? null
		: value as ExplicitBufferResourceUse;
	const resource = (explicit?.resource ?? value) as BufferResourceImpl<any>;
	const buffer: GPUBufferBindingLayout = {
		type: "storage",
		...(explicit?.buffer ?? {}),
	};
	// Uniform buffers are supported, but note the schema is analyzed with a
	// std430 layout. If the struct does not satisfy std140 uniform alignment,
	// pipeline creation will reject it — that mismatch surfaces as a GPU
	// validation error rather than being blocked here.
	const group = explicit?.group ?? 0;
	if (!Number.isInteger(group) || group < 0) {
		throw new Error(`Bind group must be a non-negative integer, got ${group}.`);
	}
	return {
		name,
		resource,
		group,
		buffer,
		representation: resource.representation,
		...((explicit?.offset !== undefined || explicit?.size !== undefined)
			? {
				resourceBinding: {
					...(explicit.offset !== undefined ? { offset: explicit.offset } : {}),
					...(explicit.size !== undefined ? { size: explicit.size } : {}),
				},
			} : {}),
	};
}

function normalizeResources(
	resources: ShaderResources,
	aliases: TypeAliasIndex,
): NormalizedUse[] {
	const normalized: NormalizedUse[] = [];
	const nextBindingByGroup = new Map<number, number>();
	for (const [name, rawUse] of Object.entries(resources)) {
		const use = normalizeResourceUse(name, rawUse as any);
		const binding = nextBindingByGroup.get(use.group) ?? 0;
		nextBindingByGroup.set(use.group, binding + 1);
		normalized.push({
			...use,
			binding,
			// Resolved once at buffer creation: scope names for schema-defined
			// types, internal `_buffer_<id>` keys for anonymous ones. The
			// fallback covers resources created outside engine.buffer().
			typeName: use.resource.typeName
				?? resolveNamedType(
					requireDefinition(use.resource.type, `Resource '${name}'`),
					aliases,
				),
		});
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

function planTypesMap(plan: LayoutPlan | null): Map<string, TypePlan> {
	return new Map(plan?.types.map((type) => [type.name, type]) ?? []);
}

/**
 * Pick the plan whose packing layout matches a resource use. Packed uses are
 * declared as codec words sized by the packed plan; native uses as the struct
 * emitted by the native (unpacked) plan. Falls back to the other plan so a
 * type declared in only one plan still resolves.
 */
function planForUse(
	use: NormalizedUse,
	typesPlan: LayoutPlan | null,
	helpersPlan: LayoutPlan | null,
): LayoutPlan | null {
	const primary = use.representation === "packed" ? helpersPlan : typesPlan;
	return primary ?? (use.representation === "packed" ? typesPlan : helpersPlan);
}

function emitResourceDeclarations(
	uses: NormalizedUse[],
	typesPlan: LayoutPlan | null,
	helpersPlan: LayoutPlan | null,
): string {
	return uses.map((use) => {
		const plan = planForUse(use, typesPlan, helpersPlan);
		const types = planTypesMap(plan);
		const typePlan = types.get(use.typeName);
		if (!typePlan) {
			throw new Error(`Type '${use.typeName}' was not emitted into the shader plan.`);
		}
		const itemType = use.representation === "native"
			? typePlan.name
			: getStorageItemType(typePlan, types);
		const count = use.resource.descriptor.count ?? 1;
		const wgslType = count === 1 ? itemType : `array<${itemType}>`;
		if (use.buffer.type === "uniform") {
			return `@group(${use.group}) @binding(${use.binding}) var<uniform> ${use.name}: ${wgslType};`;
		}
		const access = use.buffer.type === "read-only-storage" ? "read" : "read_write";
		return `@group(${use.group}) @binding(${use.binding}) var<storage, ${access}> ${use.name}: ${wgslType};`;
	}).join("\n");
}

function buildBindingManifest(
	uses: NormalizedUse[],
	typesPlan: LayoutPlan | null,
	helpersPlan: LayoutPlan | null,
	visibility: GPUShaderStageFlags,
): LinkedBindingManifest[] {
	return uses.map((use) => {
		const plan = planForUse(use, typesPlan, helpersPlan);
		const types = planTypesMap(plan);
		const typePlan = types.get(use.typeName);
		if (!typePlan) throw new Error(`Missing TypePlan for '${use.typeName}'.`);
		const itemType = use.representation === "native"
			? typePlan.name
			: getStorageItemType(typePlan, types);
		const count = use.resource.descriptor.count ?? 1;
		return {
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
	return fields
		.map((field) => `\t${field.attribute} ${field.name}: ${field.wgslType}`)
		.join(",\n");
}

function emitOutputStruct(name: string, fields: ShaderInterfaceField[]): string {
	if (fields.length === 0) return "";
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
		const useRoots = uses.map((use) => ({
			name: use.typeName,
			instance: requireDefinition(use.resource.type, `Buffer '${use.typeName}'`),
		}));
		const byName = new Map<string, SurgicalRoot>(
			[...useRoots, ...declaredRoots, ...codecRoots].map((root) => [root.name, root]),
		);
		const nativeRoots = [...new Set([
			...uses.filter((use) => use.representation === "native").map((use) => use.typeName),
			...declaredRoots.map((root) => root.name),
		])].map((name) => byName.get(name)!);
		const packedRoots = [...new Set([
			...uses.filter((use) => use.representation === "packed").map((use) => use.typeName),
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
			mode: "binary",
			autoPack,
		});
		if (result.errors?.length) {
			throw new Error(`Schema analysis failed for '${label}': ${result.errors.join("; ")}`);
		}
		return { plan: prunePlan(result.plan, roots.map((root) => root.name)), module };
	}

	private linkComputeProgram(
		handle: ComputeHandleImpl<any, any>,
	): LinkedComputeProgram {
		const descriptor = requireDefinition(handle.descriptor, `Compute program ${handle.id}`);
		const uses = normalizeResources(descriptor.resources ?? {}, this.aliases);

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
		const { plan: typesPlan, module: typesModule } = this.buildSurgicalPlan(
			[...nativeRoots, ...packedRoots],
			label,
			this.options.schema?.autoPack ?? false,
		);
		const { plan: helpersPlan } = this.buildSurgicalPlan(packedRoots, `${label}-packed`, true);

		const typesSource = typesPlan
			? exportPlan(typesPlan, "wgsl", { outputStyle: "types" })
			: "";
		const helpersSource = helpersPlan
			? exportPlan(helpersPlan, "wgsl", { outputStyle: "helpers" })
			: "";

		const declarations = emitResourceDeclarations(uses, typesPlan, helpersPlan);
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
			bindings: buildBindingManifest(uses, typesPlan, helpersPlan, GPU_SHADER_STAGE.COMPUTE),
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
		const uses = normalizeResources(descriptor.resources ?? {}, this.aliases);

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
		const { plan: typesPlan, module: typesModule } = this.buildSurgicalPlan(
			[...nativeRoots, ...packedRoots],
			label,
			this.options.schema?.autoPack ?? false,
		);
		const { plan: helpersPlan } = this.buildSurgicalPlan(packedRoots, `${label}-packed`, true);

		const typesSource = typesPlan
			? exportPlan(typesPlan, "wgsl", { outputStyle: "types" })
			: "";
		const helpersSource = helpersPlan
			? exportPlan(helpersPlan, "wgsl", { outputStyle: "helpers" })
			: "";
		const declarations = emitResourceDeclarations(uses, typesPlan, helpersPlan);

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
		const visibility = GPU_SHADER_STAGE.VERTEX |
			(descriptor.fragment ? GPU_SHADER_STAGE.FRAGMENT : 0);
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
			bindings: buildBindingManifest(uses, typesPlan, helpersPlan, visibility),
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
