// Akcesory pól dla buforów „packed”. Bufor packed leży w shaderze jako surowe słowa
// (`array<array<u32, N>>`), a helpery z wgslEmit.ts umieją tylko całą strukturę naraz:
// `unpack_x(buf[i])` czyta N słów, `buf[i] = pack_x(v)` zeruje, składa i zapisuje N słów,
// nawet gdy zmieniło się jedno pole. Linker zna nazwę bindingu i layout, więc generuje
// funkcje na pojedyncze pole — odpowiednik `patch*` z tsCodec po stronie GPU:
//
//   particles_pos(i)               → vec2<f32>, czyta słowa 0–1
//   particles_set_pos(i, v)        → zapisuje tylko słowa 0–1
//   particles_set_damage(i, v)     → insertBits na jednym słowie (pole bitowe)
//   constraints_tag(i)             → tag unii
//   constraints_distance_constraint_lambda(i) / constraints_set_distance_constraint_lambda(i, v)
//   sim_params_dt()                → pole zagnieżdżonego structa (binding bez tablicy)
//
// Kod odczytu i zapisu pola jest ten sam co w pack/unpack: oba powstają w wgslLayout.ts.
// Akcesor trafia do źródła tylko wtedy, gdy kod programu go woła.
import type { LayoutPlan, TypePlan } from "@schema-pop/schema";
import {
	fieldPlace,
	moved,
	payloadOffset,
	type Place,
	readBits,
	START,
	toSnakeCase,
	WgslLayout,
	wordsFor,
	wordsOf,
} from "./wgslLayout";

export interface AccessorBinding {
	/** Nazwa zmiennej bindingu w WGSL. */
	name: string;
	typeName: string;
	/** Binding jest tablicą (count > 1 albo runtime-sized) — akcesory biorą indeks `i: u32`. */
	indexed: boolean;
	/** `var<storage, read_write>` — tylko wtedy powstają settery. */
	writable: boolean;
	/** Binding packed (surowe słowa). Unia leży jako słowa także w reprezentacji native. */
	packed: boolean;
}

export interface FieldAccessor {
	name: string;
	kind: "get" | "set" | "tag";
	/** Ścieżka pola od korzenia typu (wariantu dla unii), np. ["params", "dt"]. */
	path: string[];
	/** Wariant unii, którego polem jest akcesor. */
	variant?: string;
	/** Typ WGSL pola (zwracany przez getter, przyjmowany przez setter). */
	type: string;
	code: string;
}

const fn = (signature: string, body: string[]): string =>
	`fn ${signature} {\n${body.map((line) => `\t${line}\n`).join("")}}`;

/**
 * Wszystkie akcesory, jakie można wygenerować dla bindingu (bez filtrowania po użyciu).
 * Pusta lista dla typów, które nie leżą jako słowa: enum, alias, struct z atomikami i struct
 * w reprezentacji native (ten ma zwykłe pola WGSL).
 */
export function fieldAccessorsFor(binding: AccessorBinding, plan: LayoutPlan): FieldAccessor[] {
	const layout = new WgslLayout(plan);
	const root = layout.types.get(binding.typeName);
	if (!root || (root.kind !== "struct" && root.kind !== "union") || layout.hasAtomics(root)) return [];
	if (!binding.packed && root.kind !== "union") return [];

	const { name, indexed, writable } = binding;
	const at = wordsOf(indexed ? `${name}[i]` : name, wordsFor(root.paddedSize));
	const params = (extra?: string) => [indexed ? "i: u32" : "", extra ?? ""].filter((p) => p).join(", ");
	const out: FieldAccessor[] = [];

	// Pola structa leżącego od `base`; `prefix` to nazwa akcesora bez pola.
	const addFields = (
		struct: Extract<TypePlan, { kind: "struct" }>,
		base: Place,
		prefix: string,
		setPrefix: string,
		path: string[] = [],
		variant?: string,
	): void => {
		for (const field of struct.fields) {
			const f = field.type;
			if (f.kind === "unit") continue;
			const place = fieldPlace(field, base);
			const type = layout.valueType(f);
			const get = `${prefix}_${field.name}`;
			const set = `${setPrefix}_${field.name}`;
			const meta = { path: [...path, field.name], type, ...(variant ? { variant } : {}) };

			const value = layout.readExpression(f, place, at);
			out.push({
				name: get,
				kind: "get",
				...meta,
				code: fn(`${get}(${params()}) -> ${type}`, value !== null
					? [`return ${value};`]
					: [`var out: ${type};`, ...layout.read(f, place, "out", at), "return out;"]),
			});
			if (writable) {
				out.push({ name: set, kind: "set", ...meta, code: fn(`${set}(${params(`v: ${type}`)})`, layout.write(f, place, "v", at)) });
			}

			// Zagnieżdżony struct: jego pola też są dostępne bez rozpakowywania całości.
			const nested = f.kind === "reference" ? layout.types.get(f.name) : undefined;
			if (nested?.kind === "struct" && path.length < 4) addFields(nested, place, get, set, meta.path, variant);
		}
	};

	if (root.kind === "struct") {
		addFields(root, START, name, `${name}_set`);
		return out;
	}

	// Unia: tag i pola każdego wariantu-structa.
	out.push({
		name: `${name}_tag`,
		kind: "tag",
		path: [],
		type: "u32",
		code: fn(`${name}_tag(${params()}) -> u32`, [`return ${readBits(moved(START, root.tagOffset), root.tagSize * 8, at)};`]),
	});
	for (const variant of root.variants) {
		if (variant.type.kind !== "reference") continue;
		const struct = layout.types.get(variant.type.name);
		if (struct?.kind !== "struct") continue;
		const snake = toSnakeCase(struct.name);
		addFields(struct, moved(START, payloadOffset(root)), `${name}_${snake}`, `${name}_set_${snake}`, [], struct.name);
	}
	return out;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Źródło akcesorów wołanych w `code` (ciało programu + include'y). Funkcja o tej samej nazwie
 * zdefiniowana w kodzie użytkownika wygrywa — wtedy akcesora nie emitujemy.
 *
 * Akcesor pola-structa woła pack/unpack tego structa. `helpers` to źródło helperów programu:
 * akcesor, którego helpera tam nie ma (np. unia native bez `codecs`), nie powstaje — wywołanie
 * da wtedy czytelny błąd „unresolved call target” z nazwą akcesora.
 */
export function emitFieldAccessors(
	bindings: readonly AccessorBinding[],
	plan: LayoutPlan | null,
	code: string,
	helpers = "",
): string {
	if (!plan || bindings.length === 0) return "";
	const parts: string[] = [];
	for (const binding of bindings) {
		if (!code.includes(`${binding.name}_`)) continue;
		for (const accessor of fieldAccessorsFor(binding, plan)) {
			const name = escapeRegExp(accessor.name);
			if (!new RegExp(`\\b${name}\\s*\\(`).test(code)) continue;
			if (new RegExp(`\\bfn\\s+${name}\\b`).test(code)) continue;
			const needs = accessor.code.match(/\b(?:un)?pack_\w+(?=\()/g) ?? [];
			if (needs.some((helper) => !new RegExp(`\\bfn\\s+${helper}\\b`).test(helpers))) continue;
			parts.push(accessor.code);
		}
	}
	return parts.join("\n\n");
}
