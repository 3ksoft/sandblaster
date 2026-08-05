import { SchemaAnalyzer } from "@schema-pop/core";
import { exportPlan } from "@schema-pop/exporter";
import type {
	LayoutPlan,
	PopSchemaSettingsPartial,
	TypePlan,
} from "@schema-pop/schema";
import type { Scope } from "arktype";
import {
	readComputeParams,
	readShaderInterface,
	resolveNamedType,
	type ShaderInterfaceField,
	type TypeAliasIndex,
} from "./arktype";
import { ComputeHandleImpl } from "./compute";
import { GPU_SHADER_STAGE } from "./gpu";
import { RenderHandleImpl } from "./render";
import { BufferResourceImpl } from "./resource";
import type {
	AnyBufferResource,
	AnyComputeHandle,
	AnyRenderHandle,
	ExplicitBufferResourceUse,
	LinkedBindingManifest,
	LinkedComputeProgram,
	LinkedComputeProgramManifest,
	LinkedProgram,
	LinkedRenderProgram,
	LinkedRenderProgramManifest,
	SandblasterLinkResult,
	ShaderResources,
	WorkgroupSize,
} from "./types";

export interface LinkerOptions {
	schema?: PopSchemaSettingsPartial | undefined;
	autoPack?: boolean | undefined;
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
	if (buffer.type === "uniform") {
		throw new Error(
			`Uniform buffer use '${name}' is intentionally deferred. Storage and read-only-storage are supported.`,
		);
	}
	const group = explicit?.group ?? 0;
	if (!Number.isInteger(group) || group < 0) {
		throw new Error(`Bind group must be a non-negative integer, got ${group}.`);
	}
	return {
		name,
		resource,
		group,
		buffer,
		representation: explicit?.representation ?? "packed",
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
			typeName: resolveNamedType(use.resource.type, aliases),
		});
	}
	return normalized;
}

function emitResourceDeclarations(
	uses: NormalizedUse[],
	plan: LayoutPlan | null,
): string {
	const types = new Map<string, TypePlan>(
		plan?.types.map((type) => [type.name, type]) ?? [],
	);
	return uses.map((use) => {
		const typePlan = types.get(use.typeName);
		if (!typePlan) {
			throw new Error(`Type '${use.typeName}' was not emitted into the shader plan.`);
		}
		const itemType = use.representation === "native"
			? typePlan.name
			: getStorageItemType(typePlan, types);
		const count = use.resource.descriptor.count ?? 1;
		const wgslType = count === 1 ? itemType : `array<${itemType}>`;
		const access = use.buffer.type === "read-only-storage" ? "read" : "read_write";
		return `@group(${use.group}) @binding(${use.binding}) var<storage, ${access}> ${use.name}: ${wgslType};`;
	}).join("\n");
}

function buildBindingManifest(
	uses: NormalizedUse[],
	plan: LayoutPlan | null,
	visibility: GPUShaderStageFlags,
): LinkedBindingManifest[] {
	const types = new Map<string, TypePlan>(
		plan?.types.map((type) => [type.name, type]) ?? [],
	);
	return uses.map((use) => {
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

export class ShaderLinker {
	constructor(
		private readonly scope: Scope<any>,
		private readonly aliases: TypeAliasIndex,
		private readonly options: LinkerOptions = {},
	) {}

	link(
		computePrograms: readonly ComputeHandleImpl<any, any>[],
		renderPrograms: readonly RenderHandleImpl<any, any, any, any, any>[],
	): SandblasterLinkResult {
		const programs: LinkedProgram[] = [
			...computePrograms.map((program) => this.linkComputeProgram(program)),
			...renderPrograms.map((program) => this.linkRenderProgram(program)),
		];
		programs.sort((a, b) => a.manifest.id - b.manifest.id);
		return { programs };
	}

	private buildPlan(typeRoots: string[], label: string): LayoutPlan | null {
		if (typeRoots.length === 0) return null;
		// ArkType's selective export does not retain every named dependency. Analyze
		// the complete vocabulary first, then retain the transitive TypePlan closure.
		const module = (this.scope as any).export();
		const result = new SchemaAnalyzer().analyze(module, {
			...this.options.schema,
			schemaName: this.options.schema?.schemaName ?? label,
			layout: "std430",
			mode: "binary",
			autoPack: this.options.autoPack ?? this.options.schema?.autoPack ?? false,
		});
		if (result.errors?.length) {
			throw new Error(`Schema analysis failed for '${label}': ${result.errors.join("; ")}`);
		}
		const plan = result.plan;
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
			if (!type) throw new Error(`Schema type '${name}' was not found while linking '${label}'.`);
			selected.add(name);
			visitValue(type);
		};
		for (const root of typeRoots) visitType(root);
		return {
			...plan,
			types: plan.types.filter((type) => selected.has(type.name)),
		};
	}

	private linkComputeProgram(
		handle: ComputeHandleImpl<any, any>,
	): LinkedComputeProgram {
		const descriptor = handle.descriptor;
		const uses = normalizeResources(descriptor.resources ?? {}, this.aliases);
		const typeRoots = [...new Set([
			...uses.map((use) => use.typeName),
			...(descriptor.types ?? []).map((type) => resolveNamedType(type, this.aliases)),
		])];
		const label = descriptor.label ?? `compute-${handle.id}`;
		const plan = this.buildPlan(typeRoots, label);
		const packedRoots = [...new Set(
			[
				...uses.filter((use) => use.representation === "packed").map((use) => use.typeName),
				...(descriptor.codecs ?? []).map((type) => resolveNamedType(type, this.aliases)),
			],
		)];
		const helperPlan = this.buildPlan(packedRoots, `${label}-helpers`);
		const typesSource = plan
			? exportPlan(plan, "wgsl", { outputStyle: "types" })
			: "";
		const helpersSource = helperPlan
			? exportPlan(helperPlan, "wgsl", { outputStyle: "helpers" })
			: "";
		const declarations = emitResourceDeclarations(uses, plan);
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
			bindings: buildBindingManifest(uses, plan, GPU_SHADER_STAGE.COMPUTE),
			groups: [...new Set(uses.map((use) => use.group))].sort((a, b) => a - b),
			typeRoots,
		};
		handle._link(source, manifest);
		return { kind: "compute", handle: handle as AnyComputeHandle, manifest, source, plan };
	}

	private linkRenderProgram(
		handle: RenderHandleImpl<any, any, any, any, any>,
	): LinkedRenderProgram {
		const descriptor = handle.descriptor;
		const uses = normalizeResources(descriptor.resources ?? {}, this.aliases);
		const typeRoots = [...new Set([
			...uses.map((use) => use.typeName),
			...(descriptor.types ?? []).map((type) => resolveNamedType(type, this.aliases)),
		])];
		const label = descriptor.label ?? `render-${handle.id}`;
		const plan = this.buildPlan(typeRoots, label);
		const packedRoots = [...new Set(
			[
				...uses.filter((use) => use.representation === "packed").map((use) => use.typeName),
				...(descriptor.codecs ?? []).map((type) => resolveNamedType(type, this.aliases)),
			],
		)];
		const helperPlan = this.buildPlan(packedRoots, `${label}-helpers`);
		const typesSource = plan
			? exportPlan(plan, "wgsl", { outputStyle: "types" })
			: "";
		const helpersSource = helperPlan
			? exportPlan(helperPlan, "wgsl", { outputStyle: "helpers" })
			: "";
		const declarations = emitResourceDeclarations(uses, plan);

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
			bindings: buildBindingManifest(uses, plan, visibility),
			groups: [...new Set(uses.map((use) => use.group))].sort((a, b) => a - b),
			typeRoots,
		};
		handle._link(source, manifest);
		return { kind: "render", handle: handle as AnyRenderHandle, manifest, source, plan };
	}
}
