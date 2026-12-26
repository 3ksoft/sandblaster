/**
 * Device limits checked while linking, so a program that a weaker device would reject (or, worse,
 * run on the wrong bytes) is found on the machine that builds it. No device is needed: everything
 * follows from the manifests and layout plans.
 */
import type { Field, TypePlan } from "@schema-pop/schema";
import { GPU_SHADER_STAGE } from "./gpu";
import type { LinkedBindingManifest, LinkedProgram, LinkLimits } from "./types";
import { WgslLayout } from "./wgslLayout";

interface FarMember {
	path: string;
	offset: number;
}

/** Outermost struct members of `type` that start at byte `limit` or later, however deep they are. */
function farMembers(layout: WgslLayout, type: TypePlan, limit: number, base = 0, path = type.name): FarMember[] {
	const inField = (f: Field, offset: number, at: string, besideAtomics: boolean): FarMember[] => {
		if (f.kind === "array") return inField(f.item, offset, `${at}[]`, besideAtomics);
		const named = f.kind === "reference" ? layout.types.get(f.name) : undefined;
		// Raw words, not struct members: see WgslLayout.storageType.
		if (!named || (besideAtomics && !layout.hasAtomics(named))) return [];
		return farMembers(layout, named, limit, offset, at);
	};
	if (type.kind === "alias") return inField(type.type as Field, base, path, false);
	if (type.kind !== "struct") return [];
	const atomics = layout.hasAtomics(type);
	return type.fields.flatMap((field) => {
		const offset = base + field.offset;
		const here = `${path}.${field.name}`;
		return offset >= limit ? [{ path: here, offset }] : inField(field.type, offset, here, atomics);
	});
}

const isStorage = (binding: LinkedBindingManifest): boolean =>
	binding.kind === "buffer" && binding.buffer?.type !== "uniform";

/** One line per problem; a buffer type shared by many programs is reported once. */
export function limitProblems(programs: readonly LinkedProgram[], limits: LinkLimits): string[] {
	const problems: string[] = [];
	const far = new Map<string, { members: FarMember[]; programs: string[] }>();

	for (const { kind, label, manifest, plan } of programs) {
		const storage = manifest.bindings.filter(isStorage);

		if (limits.maxStructMemberOffset !== undefined && plan) {
			const layout = new WgslLayout(plan);
			const names = new Set(storage.filter((b) => b.representation === "native").map((b) => b.resourceType ?? ""));
			for (const name of names) {
				const type = layout.types.get(name);
				const members = type ? farMembers(layout, type, limits.maxStructMemberOffset) : [];
				if (members.length === 0) continue;
				const known = far.get(name) ?? { members, programs: [] };
				known.programs.push(label);
				far.set(name, known);
			}
		}

		const perStage = limits.maxStorageBuffersPerShaderStage;
		const stages = [
			["vertex", GPU_SHADER_STAGE.VERTEX, limits.maxStorageBuffersInVertexStage],
			["fragment", GPU_SHADER_STAGE.FRAGMENT, limits.maxStorageBuffersInFragmentStage],
			["compute", GPU_SHADER_STAGE.COMPUTE, undefined],
		] as const;
		for (const [stage, bit, own] of stages) {
			const limit = Math.min(perStage ?? Infinity, own ?? Infinity);
			const used = storage.filter((binding) => binding.visibility & bit).map((binding) => binding.name);
			if (used.length > limit) {
				problems.push(`${kind} '${label}': ${used.length} storage ${used.length === 1 ? "buffer" : "buffers"} in the ${stage} stage, limit ${limit} (${used.join(", ")})`);
			}
		}

		if (manifest.kind === "compute" && limits.maxComputeInvocationsPerWorkgroup !== undefined) {
			const [x, y, z] = manifest.workgroupSize;
			if (x * y * z > limits.maxComputeInvocationsPerWorkgroup) {
				problems.push(`${kind} '${label}': ${x * y * z} invocations in a workgroup, limit ${limits.maxComputeInvocationsPerWorkgroup}`);
			}
		}

		if (limits.denseBindGroups && manifest.groups.some((group, index) => group !== index)) {
			const maxGroup = manifest.groups[manifest.groups.length - 1] ?? -1;
			const present = new Set(manifest.groups);
			const missing: number[] = [];
			for (let g = 0; g < maxGroup; g++) if (!present.has(g)) missing.push(g);
			problems.push(`${kind} '${label}': sparse bind groups [${manifest.groups.join(", ")}] (missing ${missing.join(", ")})`);
		}
	}

	const some = (items: readonly string[]): string =>
		`${items.slice(0, 3).join(", ")}${items.length > 3 ? ` and ${items.length - 3} more` : ""}`;
	for (const [name, { members, programs: users }] of far) {
		problems.push(
			`native buffer type '${name}': members at byte ${limits.maxStructMemberOffset} or later: ` +
			`${some(members.map(({ path, offset }) => `${path} (${offset})`))}; bound in ${some(users)}`,
		);
	}
	return problems;
}
