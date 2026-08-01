import { SchemaAnalyzer } from "@schema-pop/core";
import { exportPlan } from "@schema-pop/exporter";
import type {
	LayoutPlan,
	PopSchemaSettingsPartial,
	TypePlan,
} from "@schema-pop/schema";
import type { Scope } from "arktype";
import { readComputeParams, resolveNamedType, type TypeAliasIndex } from "./arktype";
import { BufferResourceImpl } from "./resource";
import { ComputeHandleImpl } from "./compute";
import type {
	AnyBufferResource,
	AnyComputeHandle,
	ExplicitBufferResourceUse,
	LinkedBindingManifest,
	LinkedComputeProgram,
	LinkedComputeProgramManifest,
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

/**
 * schema-pop's WGSL exporter emits clean logical types plus pack/unpack helpers.
 * Non-atomic records are physically exposed as raw words; atomic structs and
 * already-raw union/enum forms can be bound directly.
 */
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
	if (!WGSL_IDENTIFIER.test(name)) {
		throw new Error(`Resource name '${name}' is not a valid WGSL identifier.`);
	}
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
			`Uniform buffer use '${name}' is intentionally deferred in Sandblaster v1. Storage and read-only-storage are supported.`,
		);
	}
	return {
		name,
		resource,
		group: (() => {
			const group = explicit?.group ?? 0;
			if (!Number.isInteger(group) || group < 0) {
				throw new Error(`Bind group must be a non-negative integer, got ${group}.`);
			}
			return group;
		})(),
		buffer,
		...((explicit?.offset !== undefined || explicit?.size !== undefined)
			? {
				resourceBinding: {
					...(explicit.offset !== undefined ? { offset: explicit.offset } : {}),
					...(explicit.size !== undefined ? { size: explicit.size } : {}),
				},
			} : {}),
	};
}

export class ComputeLinker {
	constructor(
		private readonly scope: Scope<any>,
		private readonly aliases: TypeAliasIndex,
		private readonly options: LinkerOptions = {},
	) {}

	link(programs: readonly ComputeHandleImpl<any, any>[]): SandblasterLinkResult {
		return {
			programs: programs.map((program) => this.linkProgram(program)),
		};
	}

	private linkProgram(
		handle: ComputeHandleImpl<any, any>,
	): LinkedComputeProgram {
		const descriptor = handle.descriptor;
		const resources = descriptor.resources ?? {};
		const normalized: NormalizedUse[] = [];
		const nextBindingByGroup = new Map<number, number>();

		for (const [name, rawUse] of Object.entries(resources as ShaderResources)) {
			const use = normalizeResourceUse(name, rawUse as any);
			const binding = nextBindingByGroup.get(use.group) ?? 0;
			nextBindingByGroup.set(use.group, binding + 1);
			normalized.push({
				...use,
				binding,
				typeName: resolveNamedType(use.resource.type, this.aliases),
			});
		}

		const typeRoots = [...new Set(normalized.map((use) => use.typeName))];
		const plan = this.buildPlan(typeRoots, descriptor.label ?? `compute-${handle.id}`);
		const source = this.emitSource(handle, normalized, plan);
		const manifest = this.buildManifest(handle, normalized, plan);
		handle._link(source, manifest);

		return {
			handle: handle as AnyComputeHandle,
			manifest,
			source,
			plan,
		};
	}

	private buildPlan(typeRoots: string[], label: string): LayoutPlan | null {
		if (typeRoots.length === 0) return null;
		const module = (this.scope as any).export(...typeRoots);
		const { plan } = new SchemaAnalyzer().analyze(module, {
			...this.options.schema,
			schemaName: this.options.schema?.schemaName ?? label,
			layout: "std430",
			mode: "binary",
			autoPack: this.options.autoPack ?? this.options.schema?.autoPack ?? false,
		});
		return plan;
	}

	private emitSource(
		handle: ComputeHandleImpl<any, any>,
		uses: NormalizedUse[],
		plan: LayoutPlan | null,
	): string {
		const typesSource = plan ? exportPlan(plan, "wgsl") : "";
		const types = new Map<string, TypePlan>(
			plan?.types.map((type) => [type.name, type]) ?? [],
		);
		const declarations = uses.map((use) => {
			const typePlan = types.get(use.typeName);
			if (!typePlan) {
				throw new Error(
					`Type '${use.typeName}' was not emitted into the shader plan.`,
				);
			}
			const itemType = getStorageItemType(typePlan, types);
			const count = use.resource.descriptor.count ?? 1;
			const wgslType = count === 1 ? itemType : `array<${itemType}>`;
			const access = use.buffer.type === "read-only-storage" ? "read" : "read_write";
			return `@group(${use.group}) @binding(${use.binding}) var<storage, ${access}> ${use.name}: ${wgslType};`;
		}).join("\n");

		const params = readComputeParams(handle.descriptor.compute.params);
		const paramsSource = params
			.map((param) => `\t@builtin(${param.builtin}) ${param.name}: ${param.wgslType}`)
			.join(",\n");
		const entryPoint = handle.descriptor.compute.entryPoint ?? "main";
		if (!WGSL_IDENTIFIER.test(entryPoint)) {
			throw new Error(`Entry point '${entryPoint}' is not a valid WGSL identifier.`);
		}
		const [x, y, z] = normalizeWorkgroupSize(
			handle.descriptor.compute.workgroupSize,
		);

		return [
			`// Generated by Sandblaster`,
			typesSource.trim(),
			declarations,
			`@compute`,
			`@workgroup_size(${x}, ${y}, ${z})`,
			`fn ${entryPoint}(${paramsSource ? `\n${paramsSource}\n` : ""}) {`,
			handle.descriptor.compute.code
				.split("\n")
				.map((line) => line.length > 0 ? `\t${line}` : line)
				.join("\n"),
			`}`,
		]
			.filter((part) => part.length > 0)
			.join("\n\n") + "\n";
	}

	private buildManifest(
		handle: ComputeHandleImpl<any, any>,
		uses: NormalizedUse[],
		plan: LayoutPlan | null,
	): LinkedComputeProgramManifest {
		const types = new Map<string, TypePlan>(
			plan?.types.map((type) => [type.name, type]) ?? [],
		);
		const bindings: LinkedBindingManifest[] = uses.map((use) => {
			const typePlan = types.get(use.typeName)!;
			const itemType = getStorageItemType(typePlan, types);
			const count = use.resource.descriptor.count ?? 1;
			return {
				name: use.name,
				resourceId: use.resource.id,
				resourceType: use.typeName,
				group: use.group,
				binding: use.binding,
				buffer: use.buffer,
				...(use.resourceBinding !== undefined ? { resourceBinding: use.resourceBinding } : {}),
				wgslType: count === 1 ? itemType : `array<${itemType}>`,
			};
		});
		return {
			kind: "compute",
			id: handle.id,
			label: handle.descriptor.label ?? `compute-${handle.id}`,
			entryPoint: handle.descriptor.compute.entryPoint ?? "main",
			workgroupSize: normalizeWorkgroupSize(
				handle.descriptor.compute.workgroupSize,
			),
			bindings,
			groups: [...new Set(bindings.map((binding) => binding.group))].sort((a, b) => a - b),
			typeRoots: [...new Set(bindings.map((binding) => binding.resourceType))],
		};
	}
}
