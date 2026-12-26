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
//   sim_colliders(i)               → jeden element tablicy; każda tablica po drodze to kolejny indeks
//   sim_colliders_pos(i)           → pole structa z tablicy
//   sim_forces_tag(i)              → tag unii z tablicy; sim_forces_wind_speed(i) to pole wariantu
//
// Całej tablicy żaden akcesor nie zwraca: kompilatory ograniczają rozmiar wartości podawanych do
// funkcji (patrz MAX_BY_VALUE_BYTES w wgslEmit.ts), a program i tak czyta ją po elemencie.
//
// Bufor packed z atomikami to `array<atomic<u32>, N>`, a pola atomowe dostają jeszcze operacje:
//
//   acc_deltas_x_add(i, v)         → atomicAdd, zwraca poprzednią wartość; tak samo _sub, _min,
//                                    _max, _and, _or, _xor i _exchange
//   topology_edges_key_word(i)     → indeks słowa, dla `&topology[topology_edges_key_word(i)]`
//
// Kod odczytu i zapisu pola jest ten sam co w pack/unpack: oba powstają w wgslLayout.ts.
// Akcesor trafia do źródła tylko wtedy, gdy kod programu go woła.
import type { Field, LayoutPlan, TypePlan } from "@schema-pop/schema";
import {
	arrayLength,
	fieldPlace,
	isAtomic,
	isList,
	moved,
	numberType,
	payloadOffset,
	type Place,
	readBits,
	START,
	toSnakeCase,
	WgslLayout,
	wordIndex,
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
	/** `atomic`: operacja na polu atomowym; `word`: indeks jego słowa w elemencie bufora. */
	kind: "get" | "set" | "tag" | "atomic" | "word";
	/** Ścieżka pola od korzenia typu, np. ["params", "dt"]. Wariantów unii po drodze w niej nie ma. */
	path: string[];
	/** Długości tablic na tej ścieżce. Akcesor bierze po jednym indeksie na każdą, po `i` bufora. */
	lengths: number[];
	/** Wariant unii (najgłębszej na ścieżce), którego polem jest akcesor. */
	variant?: string;
	/** Typ WGSL pola (zwracany przez getter, przyjmowany przez setter). */
	type: string;
	code: string;
}

const fn = (signature: string, body: string[]): string =>
	`fn ${signature} {\n${body.map((line) => `\t${line}\n`).join("")}}`;

const ATOMIC_OPS = ["add", "sub", "min", "max", "and", "or", "xor", "exchange"] as const;

/** Nazwa n-tego indeksu akcesora: i, j, k, i3, i4… (`v` to wartość). */
const indexName = (n: number): string => ["i", "j", "k"][n] ?? `i${n}`;

/**
 * Wszystkie akcesory, jakie można wygenerować dla bindingu (bez filtrowania po użyciu).
 * Pusta lista dla typów, które nie leżą jako słowa: enum, alias i struct w reprezentacji native
 * (ten ma zwykłe pola WGSL).
 */
export function fieldAccessorsFor(binding: AccessorBinding, plan: LayoutPlan): FieldAccessor[] {
	const layout = new WgslLayout(plan);
	const root = layout.types.get(binding.typeName);
	if (!root || (root.kind !== "struct" && root.kind !== "union")) return [];
	if (!binding.packed && root.kind !== "union") return [];

	const { name, indexed, writable } = binding;
	const words = wordsFor(root.paddedSize);
	// Musi się zgadzać z WgslLayout.packedElementType, czyli z deklaracją bindingu.
	const at = wordsOf(indexed ? `${name}[i]` : name, words, writable && layout.hasAtomics(root));
	const first = indexed ? 1 : 0;
	const out: FieldAccessor[] = [];

	/** `get` i `set` to nazwy akcesorów, reszta opisuje drogę do pola. */
	interface Target {
		get: string;
		set: string;
		path: string[];
		lengths: number[];
		variant?: string;
	}

	/** Parametry: indeks bufora, indeksy tablic po drodze, na końcu wartość. */
	const params = ({ lengths }: Pick<Target, "lengths">, value?: string, ofBuffer = indexed): string => [
		...(ofBuffer ? [`${indexName(0)}: u32`] : []),
		...lengths.map((_, k) => `${indexName(first + k)}: u32`),
		...(value ? [`v: ${value}`] : []),
	].join(", ");

	const addAtomic = (f: Field, type: string, place: Place, target: Target): void => {
		const { get, set, ...rest } = target;
		const meta = { ...rest, type };
		const word = `&${at.at(wordIndex(place))}`;
		const cast = (to: string, value: string): string => (type === "u32" ? value : `bitcast<${to}>(${value})`);
		for (const op of ATOMIC_OPS) {
			// Słowa są `atomic<u32>`, więc liczby ze znakiem porównałyby się źle. Reszta działa na bitach.
			if (type !== "u32" && (op === "min" || op === "max")) continue;
			const call = `atomic${op[0]!.toUpperCase()}${op.slice(1)}(${word}, ${cast("u32", "v")})`;
			out.push({
				name: `${get}_${op}`,
				kind: "atomic",
				...meta,
				code: fn(`${get}_${op}(${params(target, type)}) -> ${type}`, [`return ${cast(type, call)};`]),
			});
		}
		// Wynik atomicCompareExchangeWeak ma typ bez nazwy, więc CAS musi wywołać sam program.
		if (words > 1) {
			out.push({
				name: `${get}_word`,
				kind: "word",
				...meta,
				type: "u32",
				code: fn(`${get}_word(${params(target, undefined, false)}) -> u32`, [`return ${wordIndex(place)};`]),
			});
		}
	};

	const addValue = (field: Field, place: Place, target: Target): void => {
		const f = layout.behindAlias(field);
		if (f.kind === "unit") return;
		if (isList(f)) {
			const index = indexName(first + target.lengths.length);
			addValue(f.item, layout.elementPlace(f, place, index), { ...target, lengths: [...target.lengths, arrayLength(f)] });
			return;
		}
		const nested = f.kind === "reference" ? layout.types.get(f.name) : undefined;
		// Structa z atomikami nie da się podać przez wartość; zostają jego pola.
		if (!layout.hasAtomics(nested)) {
			const { get, set, ...rest } = target;
			const type = isAtomic(f) ? numberType(f) : layout.valueType(f);
			const value = layout.readExpression(f, place, at);
			out.push({
				name: get,
				kind: "get",
				...rest,
				type,
				code: fn(`${get}(${params(target)}) -> ${type}`, value !== null
					? [`return ${value};`]
					: [`var out: ${type};`, ...layout.read(f, place, "out", at), "return out;"]),
			});
			// Unia zajmuje całe słowa, ale pole jej wariantu może być węższe, a wtedy atomik go nie zapisze.
			if (writable && !(at.atomic && layout.narrowField(f, set))) {
				out.push({ name: set, kind: "set", ...rest, type, code: fn(`${set}(${params(target, type)})`, layout.write(f, place, "v", at)) });
				if (isAtomic(f)) addAtomic(f, type, place, target);
			}
		}
		// Zagnieżdżony struct albo unia: ich pola też są dostępne bez rozpakowywania całości.
		if (target.path.length >= 5) return;
		if (nested?.kind === "struct") addFields(nested, place, target);
		if (nested?.kind === "union") addUnion(nested, place, target);
	};

	/** Pola structa leżącego od `base`; `owner` opisuje drogę do niego samego. */
	const addFields = (struct: Extract<TypePlan, { kind: "struct" }>, base: Place, owner: Target): void => {
		for (const field of struct.fields) {
			addValue(field.type, fieldPlace(field, base), {
				...owner,
				get: `${owner.get}_${field.name}`,
				set: `${owner.set}_${field.name}`,
				path: [...owner.path, field.name],
			});
		}
	};

	/** Unia leżąca od `base`: jej tag i pola każdego wariantu-structa. */
	const addUnion = (union: Extract<TypePlan, { kind: "union" }>, base: Place, owner: Target): void => {
		const { get, set, ...rest } = owner;
		const tag = readBits(moved(base, union.tagOffset), union.tagSize * 8, at);
		out.push({ name: `${get}_tag`, kind: "tag", ...rest, type: "u32", code: fn(`${get}_tag(${params(owner)}) -> u32`, [`return ${tag};`]) });
		for (const variant of union.variants) {
			const struct = variant.type.kind === "reference" ? layout.types.get(variant.type.name) : undefined;
			if (struct?.kind !== "struct") continue;
			const snake = toSnakeCase(struct.name);
			addFields(struct, moved(base, payloadOffset(union)), { ...rest, get: `${get}_${snake}`, set: `${set}_${snake}`, variant: struct.name });
		}
	};

	const owner: Target = { get: name, set: `${name}_set`, path: [], lengths: [] };
	if (root.kind === "struct") {
		addFields(root, START, owner);
		// Pole `temp_max` ma tę samą nazwę co operacja `max` na polu `temp`, a `joint_tag` co tag unii
		// `joint`. Wygrywa pole; operację program może zrobić sam przez `_word`.
		const isExtra = ({ kind, variant }: FieldAccessor): boolean =>
			kind === "atomic" || kind === "word" || kind === "tag" || variant !== undefined;
		const taken = new Set(out.filter((accessor) => !isExtra(accessor)).map((accessor) => accessor.name));
		return out.filter((accessor) => !isExtra(accessor) || !taken.has(accessor.name));
	}

	addUnion(root, START, owner);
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
