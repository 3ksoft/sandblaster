/**
 * Build-time projection of a linked artifact onto the runtime artifact.
 * Not part of the runtime import graph: it reads layout plans and may parse
 * JSON, neither of which an ahead-of-time compiled runtime can afford.
 */
import { alignTo } from "../gpu";
import type { LinkedBindingManifest, SandblasterArtifact } from "../types";
import type {
	RuntimeArtifact,
	RuntimeBinding,
	RuntimeBufferArtifact,
	RuntimeBufferBindingType,
	RuntimeConstant,
	RuntimeProgram,
} from "./types";

function projectBinding(program: string, binding: LinkedBindingManifest): RuntimeBinding {
	if ((binding.kind ?? "buffer") !== "buffer") {
		throw new Error(
			`Program '${program}' binds ${binding.kind} '${binding.name}'; the runtime artifact supports buffers only.`,
		);
	}
	const layout = binding.buffer;
	if (!layout) throw new Error(`Program '${program}': buffer binding '${binding.name}' has no layout.`);
	const type: RuntimeBufferBindingType = layout.type === "storage" || layout.type === "read-only-storage"
		? layout.type
		: "uniform";
	return {
		name: binding.name,
		resourceId: binding.resourceId,
		group: binding.group,
		binding: binding.binding,
		visibility: binding.visibility,
		buffer: {
			type,
			hasDynamicOffset: layout.hasDynamicOffset === true,
			minBindingSize: layout.minBindingSize ?? 0,
		},
		offset: binding.resourceBinding?.offset ?? 0,
		size: binding.resourceBinding?.size ?? -1,
		wgslType: binding.wgslType ?? "",
	};
}

/** With an explicit selection, retain only the buffers used by those programs.
 * Resource IDs stay unchanged, even when the remaining IDs are sparse. */
export function toRuntimeArtifact(
	serialized: SandblasterArtifact | string,
	options?: { programs: readonly string[] },
): RuntimeArtifact {
	const artifact: SandblasterArtifact = typeof serialized === "string"
		? JSON.parse(serialized) as SandblasterArtifact
		: serialized;
	if (artifact.format !== "sandblaster" || artifact.version !== 1) {
		throw new Error("toRuntimeArtifact: expected a version 1 Sandblaster artifact.");
	}
	let selected = artifact.programs;
	let resources = artifact.buffers;
	if (options) {
		const labels = new Set(options.programs);
		if (!labels.size || labels.size !== options.programs.length) {
			throw new Error("toRuntimeArtifact: select one or more distinct program labels.");
		}
		selected = artifact.programs.filter(p => labels.has(p.label));
		for (const label of labels) {
			if (selected.filter(p => p.label === label).length !== 1) {
				throw new Error(`Expected exactly one program labelled '${label}'.`);
			}
		}
		const ids = new Set(selected.flatMap(p => p.kind === "compute"
			? p.manifest.bindings.map(b => b.resourceId) : []));
		resources = artifact.buffers.filter(b => ids.has(b.resourceId));
	} else if ((artifact.textures ?? []).length > 0 || (artifact.samplers ?? []).length > 0) {
		throw new Error("toRuntimeArtifact: textures and samplers are not supported by the runtime artifact.");
	}

	const buffers: RuntimeBufferArtifact[] = resources.map((buffer) => {
		const typePlan = buffer.plan.types.find((type) => type.name === buffer.typeName);
		if (!typePlan) throw new Error(`Missing TypePlan for '${buffer.typeName}'.`);
		return {
			resourceId: buffer.resourceId,
			label: buffer.label ?? "",
			typeName: buffer.typeName,
			count: buffer.count,
			// Same rule as Sandblaster.materializeBuffer().
			physicalStride: alignTo(Math.max(4, typePlan.paddedSize ?? typePlan.size ?? 4), 4),
		};
	});

	const programs: RuntimeProgram[] = selected.map((program) => {
		if (program.kind !== "compute") {
			throw new Error(`toRuntimeArtifact: render program '${program.label}' is not supported.`);
		}
		const manifest = program.manifest;
		const constants: RuntimeConstant[] = Object.entries(program.pipeline.constants ?? {})
			.map(([key, value]) => ({ key, value }));
		return {
			id: manifest.id,
			label: manifest.label,
			source: program.source,
			entryPoint: manifest.entryPoint,
			workgroupSize: [manifest.workgroupSize[0], manifest.workgroupSize[1], manifest.workgroupSize[2]],
			groups: [...manifest.groups].sort((a, b) => a - b),
			bindings: manifest.bindings.map((binding) => projectBinding(manifest.label, binding)),
			pipelineLabel: program.pipeline.label ?? "",
			constants,
		};
	});

	const ids = new Set(buffers.map(buffer => buffer.resourceId));
	for (const program of programs) {
		for (const binding of program.bindings) {
			if (!ids.has(binding.resourceId)) {
				throw new Error(`Missing buffer '${binding.name}' for program '${program.label}'.`);
			}
		}
	}
	return { format: "sandblaster-runtime", version: 1, buffers, programs };
}

/**
 * Print a runtime artifact as a TypeScript module exporting `exportName`.
 * `typesImport` is the specifier the module imports RuntimeArtifact from —
 * a relative path when the consumer is compiled ahead of time.
 */
export function runtimeArtifactModule(
	artifact: RuntimeArtifact,
	exportName: string,
	typesImport: string,
	header = "",
): string {
	return `// THIS FILE IS AUTO-GENERATED - DO NOT EDIT\n${header}`
		+ `import type { RuntimeArtifact } from ${JSON.stringify(typesImport)};\n\n`
		+ `export const ${exportName}: RuntimeArtifact = ${JSON.stringify(artifact, null, "\t")};\n`;
}

// ---------------------------------------------------------------------------
// Record codecs

interface PlanPrimitive {
	kind: "primitive";
	binaryType?: string;
	name?: string;
}

interface PlanReference {
	kind: "reference";
	name: string;
}

interface PlanField {
	name: string;
	offset: number;
	type: PlanPrimitive | PlanReference | { kind: string; name?: string };
}

interface PlanStruct {
	kind: "struct";
	name: string;
	size: number;
	paddedSize?: number;
	fields: PlanField[];
}

interface PlanEnum {
	kind: "enum";
	name: string;
	underlyingType?: string;
	variants: Array<{ name: string; value: number }>;
}

const SCALAR_ACCESSORS: Record<string, string> = {
	u32: "Uint32",
	i32: "Int32",
	f32: "Float32",
	u8: "Uint8",
	u16: "Uint16",
};

function scalarAccessor(type: string | undefined, where: string): string {
	const accessor = type === undefined ? undefined : SCALAR_ACCESSORS[type];
	if (!accessor) throw new Error(`runtimeRecordModule: ${where} has unsupported scalar type '${type}'.`);
	return accessor;
}

/**
 * Print a codec module for the named buffer record types, derived from the
 * artifact's own layout plans — so the byte offsets are exactly the ones the
 * linked WGSL declares (including autoSort reordering), which a codec built
 * from a separately analyzed schema cannot promise.
 *
 * Emits, per struct: `interface <Name>`, `SIZEOF_<Name>`, `serialize<Name>()`
 * and `deserialize<Name>()`; per enum: a string-literal union with its own
 * serialize/deserialize. Only scalar (u8/u16/u32/i32/f32) and enum fields are
 * supported; anything else throws, so a record the generator cannot express
 * fails the build instead of producing a wrong codec. The output has no
 * imports, namespaces, `any` or module-level state, so it compiles ahead of
 * time (scriptc) as well as in browsers.
 */
export function runtimeRecordModule(
	serialized: SandblasterArtifact | string,
	typeNames: readonly string[],
	header = "",
): string {
	const artifact: SandblasterArtifact = typeof serialized === "string"
		? JSON.parse(serialized) as SandblasterArtifact
		: serialized;
	const enums = new Map<string, PlanEnum>();
	const parts: string[] = [];

	const enumCodec = (plan: PlanEnum): string => {
		const accessor = scalarAccessor(plan.underlyingType ?? "u8", `enum ${plan.name}`);
		const union = plan.variants.map((variant) => JSON.stringify(variant.name)).join(" | ");
		const reads = plan.variants
			.map((variant) => `\tif (raw === ${variant.value}) return ${JSON.stringify(variant.name)};`)
			.join("\n");
		const writes = plan.variants
			.map((variant) => `\tif (value === ${JSON.stringify(variant.name)}) { view.set${accessor}(offset, ${variant.value}${accessor === "Uint8" ? "" : ", true"}); return; }`)
			.join("\n");
		return `export type ${plan.name} = ${union};\n\n`
			+ `export function deserialize${plan.name}(view: DataView, offset: number): ${plan.name} {\n`
			+ `\tconst raw = view.get${accessor}(offset${accessor === "Uint8" ? "" : ", true"});\n${reads}\n`
			+ `\tthrow new Error(\`Unknown ${plan.name} value \${raw}\`);\n}\n\n`
			+ `export function serialize${plan.name}(value: ${plan.name}, view: DataView, offset: number): void {\n${writes}\n}\n`;
	};

	for (const typeName of typeNames) {
		const buffer = artifact.buffers.find((candidate) => candidate.typeName === typeName);
		if (!buffer) throw new Error(`runtimeRecordModule: no artifact buffer holds '${typeName}'.`);
		const types = buffer.plan.types as unknown as Array<PlanStruct | PlanEnum | { kind: string; name: string }>;
		const struct = types.find((type) => type.name === typeName);
		if (!struct || struct.kind !== "struct") throw new Error(`runtimeRecordModule: '${typeName}' is not a struct.`);
		const plan = struct as PlanStruct;

		const members: string[] = [];
		const writes: string[] = [];
		const reads: string[] = [];
		for (const field of plan.fields) {
			const at = field.offset === 0 ? "offset" : `offset + ${field.offset}`;
			if (field.type.kind === "primitive") {
				const primitive = field.type as PlanPrimitive;
				const accessor = scalarAccessor(primitive.binaryType ?? primitive.name, `${typeName}.${field.name}`);
				const endian = accessor === "Uint8" ? "" : ", true";
				members.push(`\t${field.name}: number;`);
				writes.push(`\tview.set${accessor}(${at}, value.${field.name}${endian});`);
				reads.push(`\t\t${field.name}: view.get${accessor}(${at}${endian}),`);
				continue;
			}
			const target = field.type.kind === "reference"
				? types.find((type) => type.name === (field.type as PlanReference).name)
				: undefined;
			if (!target || target.kind !== "enum") {
				throw new Error(`runtimeRecordModule: ${typeName}.${field.name} is neither a scalar nor an enum.`);
			}
			enums.set(target.name, target as PlanEnum);
			members.push(`\t${field.name}: ${target.name};`);
			writes.push(`\tserialize${target.name}(value.${field.name}, view, ${at});`);
			reads.push(`\t\t${field.name}: deserialize${target.name}(view, ${at}),`);
		}
		parts.push(
			`export interface ${typeName} {\n${members.join("\n")}\n}\n\n`
				+ `export const SIZEOF_${typeName} = ${plan.paddedSize ?? plan.size};\n\n`
				+ `export function serialize${typeName}(value: ${typeName}, view: DataView, offset: number): void {\n${writes.join("\n")}\n}\n\n`
				+ `export function deserialize${typeName}(view: DataView, offset: number): ${typeName} {\n\treturn {\n${reads.join("\n")}\n\t};\n}\n`,
		);
	}

	const enumParts = [...enums.values()].map(enumCodec);
	return `// THIS FILE IS AUTO-GENERATED - DO NOT EDIT\n${header}${[...enumParts, ...parts].join("\n")}`;
}
