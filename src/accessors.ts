// Akcesory pól dla buforów „packed”. Bufor packed leży w shaderze jako surowe słowa
// (`array<array<u32, N>>`), a helpery schema-pop umieją tylko całą strukturę naraz:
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
// Układ słów i bitów jest DOKŁADNIE ten, którego używa eksporter wgsl schema-pop w pack/unpack
// (getFieldLayout, getFieldSizeInWords, offset payloadu unii) — akcesor i pack muszą się zgadzać
// co do bitu, bo ten sam bufor czytają oba. Akcesor trafia do źródła tylko wtedy, gdy kod programu
// go woła: istniejące shadery nie zmieniają się ani o znak.
import { toSnakeCase } from "@schema-pop/exporter";
import type { LayoutPlan, TypePlan } from "@schema-pop/schema";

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

type Types = Map<string, TypePlan>;

const wordsOf = (bytes: number): number => Math.max(1, Math.ceil(bytes / 4));

function typeWords(types: Types, name: string): number {
	const t = types.get(name) as any;
	if (!t) return 1;
	if (t.kind === "enum") return 1;
	if (t.kind === "alias") return fieldWords(types, t.type);
	return wordsOf(t.paddedSize ?? t.size ?? 4);
}

function fieldWords(types: Types, f: any): number {
	if (f.kind === "primitive") return 1;
	if (f.kind === "reference") return typeWords(types, f.name);
	if (f.kind === "inlineStruct") return wordsOf(f.paddedSize ?? f.size ?? 4);
	if (f.kind === "array") {
		const len = f.exactLength || f.maxLength || 0;
		if (len >= 2 && len <= 4 && f.item.kind === "primitive" && f.item.name === "u8") return 1;
		if (len >= 2 && len <= 4 && f.item.kind === "primitive") return len;
		return len * fieldWords(types, f.item);
	}
	return 1;
}

function cleanType(types: Types, f: any): string {
	if (f.kind === "primitive") {
		if (f.atomic) return `atomic<${f.binaryType || "u32"}>`;
		if (f.name === "bool" || f.name === "boolean") return "u32";
		if (f.name === "f32") return "f32";
		if (f.name === "i32" || f.name === "i16" || f.name === "i8") return "i32";
		return "u32";
	}
	if (f.kind === "reference") return f.name;
	if (f.kind === "inlineStruct") {
		const words = fieldWords(types, f);
		return words === 1 ? "u32" : `array<u32, ${words}>`;
	}
	if (f.kind === "array") {
		const item = cleanType(types, f.item);
		const len = f.exactLength || f.maxLength || 0;
		if (len >= 2 && len <= 4 && f.item.kind === "primitive") return `vec${len}<${item}>`;
		return `array<${item}, ${len}>`;
	}
	return "u32";
}

function hasAtomics(types: Types, t: any, seen = new Set<string>()): boolean {
	if (!t || seen.has(t.name)) return false;
	seen.add(t.name);
	const field = (f: any): boolean => {
		if (f?.atomic) return true;
		if (f?.kind === "reference") return hasAtomics(types, types.get(f.name), seen);
		if (f?.kind === "array") return field(f.item);
		if (f?.kind === "optional") return field(f.inner);
		return false;
	};
	if (t.kind === "struct") return t.fields.some((f: any) => field(f.type));
	if (t.kind === "alias") return field(t.type);
	return false;
}

/** Słowo `k` elementu: wyrażenie WGSL (l-value) w buforze bindingu. */
type WordAt = (k: string) => string;

// Odczyt pola zaczynającego się na słowie `base` — lustro genUnpack z eksportera wgsl.
function genRead(types: Types, f: any, base: string, target: string, at: WordAt, depth: number): string {
	const clean = cleanType(types, f);
	const w = fieldWords(types, f);
	if (f.kind === "primitive") return `${target} = bitcast<${clean}>(${at(base)});\n`;
	if (f.kind === "reference") {
		const kind = types.get(f.name)?.kind;
		if (kind === "enum") return `${target} = ${clean}(${at(base)});\n`;
		if (kind === "union") {
			if (w === 1) return `${target} = ${at(base)};\n`;
			return `for (var j_${depth} = 0u; j_${depth} < ${w}u; j_${depth}++) { ${target}[j_${depth}] = ${at(`${base} + j_${depth}`)}; }\n`;
		}
		const snake = toSnakeCase(f.name);
		if (w === 1) return `${target} = unpack_words_to_${snake}(${at(base)});\n`;
		return `{ var tmp: array<u32, ${w}>; for (var j_${depth} = 0u; j_${depth} < ${w}u; j_${depth}++) { tmp[j_${depth}] = ${at(`${base} + j_${depth}`)}; } ${target} = unpack_words_to_${snake}(tmp); }\n`;
	}
	if (f.kind === "array") {
		const len = f.exactLength || f.maxLength || 0;
		if (clean.startsWith("vec")) {
			if (f.item.kind === "primitive" && f.item.name === "u8") {
				const args = Array.from({ length: len }, (_, i) => `extractBits(${at(base)}, ${i * 8}u, 8u)`);
				return `${target} = vec${len}<u32>(${args.join(", ")});\n`;
			}
			const inner = cleanType(types, f.item);
			const args = Array.from({ length: len }, (_, i) => `bitcast<${inner}>(${at(`${base} + ${i}u`)})`);
			return `${target} = ${clean}(${args.join(", ")});\n`;
		}
		const itemWords = fieldWords(types, f.item);
		return `for (var i_${depth} = 0u; i_${depth} < ${len}u; i_${depth}++) { ${genRead(types, f.item, `${base} + (i_${depth} * ${itemWords}u)`, `${target}[i_${depth}]`, at, depth + 1).trim()} }\n`;
	}
	if (f.kind === "inlineStruct") {
		if (w === 1) return `${target} = ${at(base)};\n`;
		return `for (var j_${depth} = 0u; j_${depth} < ${w}u; j_${depth}++) { ${target}[j_${depth}] = ${at(`${base} + j_${depth}`)}; }\n`;
	}
	return "";
}

// Zapis pola od słowa `base` — lustro genPack, ale wprost do bufora i tylko słowa tego pola.
function genWrite(types: Types, f: any, base: string, source: string, at: WordAt, depth: number): string {
	const clean = cleanType(types, f);
	const w = fieldWords(types, f);
	if (f.kind === "primitive") return `${at(base)} = bitcast<u32>(${source});\n`;
	if (f.kind === "reference") {
		const kind = types.get(f.name)?.kind;
		if (kind === "enum") return `${at(base)} = u32(${source});\n`;
		if (kind === "union") {
			if (w === 1) return `${at(base)} = ${source};\n`;
			return `for (var j_${depth} = 0u; j_${depth} < ${w}u; j_${depth}++) { ${at(`${base} + j_${depth}`)} = ${source}[j_${depth}]; }\n`;
		}
		const snake = toSnakeCase(f.name);
		if (w === 1) return `${at(base)} = pack_${snake}_to_words(${source});\n`;
		return `{ let tmp = pack_${snake}_to_words(${source}); for (var j_${depth} = 0u; j_${depth} < ${w}u; j_${depth}++) { ${at(`${base} + j_${depth}`)} = tmp[j_${depth}]; } }\n`;
	}
	if (f.kind === "array") {
		const len = f.exactLength || f.maxLength || 0;
		if (clean.startsWith("vec")) {
			const comps = ["x", "y", "z", "w"];
			if (f.item.kind === "primitive" && f.item.name === "u8") {
				let out = `${at(base)} = 0u;\n`;
				for (let i = 0; i < len; i++) out += `${at(base)} = insertBits(${at(base)}, ${source}.${comps[i]}, ${i * 8}u, 8u);\n`;
				return out;
			}
			let out = "";
			for (let i = 0; i < len; i++) out += `${at(`${base} + ${i}u`)} = bitcast<u32>(${source}.${comps[i]});\n`;
			return out;
		}
		const itemWords = fieldWords(types, f.item);
		return `for (var i_${depth} = 0u; i_${depth} < ${len}u; i_${depth}++) { ${genWrite(types, f.item, `${base} + (i_${depth} * ${itemWords}u)`, `${source}[i_${depth}]`, at, depth + 1).trim()} }\n`;
	}
	if (f.kind === "inlineStruct") {
		if (w === 1) return `${at(base)} = ${source};\n`;
		return `for (var j_${depth} = 0u; j_${depth} < ${w}u; j_${depth}++) { ${at(`${base} + j_${depth}`)} = ${source}[j_${depth}]; }\n`;
	}
	return "";
}

/**
 * Wszystkie akcesory, jakie można wygenerować dla bindingu (bez filtrowania po użyciu).
 * Pusta lista dla typów, które nie leżą jako słowa: enum, alias, struct z atomikami i struct
 * w reprezentacji native (ten ma zwykłe pola WGSL).
 */
export function fieldAccessorsFor(binding: AccessorBinding, plan: LayoutPlan): FieldAccessor[] {
	const types: Types = new Map(plan.types.map((t) => [t.name, t]));
	const root = types.get(binding.typeName) as any;
	if (!root || (root.kind !== "struct" && root.kind !== "union") || hasAtomics(types, root)) return [];
	if (!binding.packed && root.kind !== "union") return [];

	const words = wordsOf(root.paddedSize ?? root.size ?? 4);
	const { name, indexed, writable } = binding;
	const element = indexed ? `${name}[i]` : name;
	const at: WordAt = (k) => (words === 1 ? element : `${element}[${k}]`);
	const params = (extra?: string) => [indexed ? "i: u32" : "", extra ?? ""].filter((p) => p).join(", ");
	const out: FieldAccessor[] = [];

	// Pola structa `t` leżącego od słowa `baseWord`; `prefix` to nazwa akcesora bez pola.
	const struct = (
		t: any,
		baseWord: number,
		prefix: string,
		setPrefix: string,
		depth: number,
		path: string[] = [],
		variant?: string,
	): void => {
		for (const fp of t.fields) {
			const f = fp.type;
			if (f.kind === "unit") continue;
			const word = baseWord + Math.floor(fp.offset / 4);
			const shift = (fp.offset % 4) * 8 + (fp.bitOffset || 0);
			const bits = fp.bitSize || fp.size * 8;
			const clean = cleanType(types, f);
			if (f.kind === "primitive" && f.atomic) continue;
			const get = `${prefix}_${fp.name}`;
			const set = `${setPrefix}_${fp.name}`;
			const meta = { path: [...path, fp.name], type: clean, ...(variant ? { variant } : {}) };

			if (shift > 0 || bits < 32) {
				const ext = `extractBits(${at(`${word}u`)}, ${shift}u, ${bits}u)`;
				const ref = f.kind === "reference" ? types.get(f.name)?.kind : undefined;
				const packed = ref === "struct" || ref === "alias";
				const read = packed ? `unpack_words_to_${toSnakeCase(f.name)}(${ext})` : `${clean}(${ext})`;
				out.push({ name: get, kind: "get", ...meta, code: `fn ${get}(${params()}) -> ${clean} {\n\treturn ${read};\n}` });
				if (writable) {
					const value = packed ? `pack_${toSnakeCase(f.name)}_to_words(v)` : "u32(v)";
					out.push({
						name: set,
						kind: "set",
						...meta,
						code: `fn ${set}(${params(`v: ${clean}`)}) {\n\t${at(`${word}u`)} = insertBits(${at(`${word}u`)}, ${value}, ${shift}u, ${bits}u);\n}`,
					});
				}
				continue;
			}

			const read = genRead(types, f, `${word}u`, "out", at, 0);
			out.push({ name: get, kind: "get", ...meta, code: `fn ${get}(${params()}) -> ${clean} {\n\tvar out: ${clean};\n\t${read.trim()}\n\treturn out;\n}` });
			if (writable) {
				const write = genWrite(types, f, `${word}u`, "v", at, 0);
				out.push({ name: set, kind: "set", ...meta, code: `fn ${set}(${params(`v: ${clean}`)}) {\n\t${write.trim().split("\n").join("\n\t")}\n}` });
			}

			// Zagnieżdżony struct na pełnych słowach: pola dostępne bez rozpakowywania całości.
			const nested = f.kind === "reference" ? types.get(f.name) as any : undefined;
			if (nested?.kind === "struct" && !hasAtomics(types, nested) && depth < 4) {
				struct(nested, word, get, set, depth + 1, meta.path, variant);
			}
		}
	};

	if (root.kind === "struct") {
		struct(root, 0, name, `${name}_set`, 0);
		return out;
	}

	// Unia: tag i pola każdego wariantu-structa. Payload zaczyna się od słowa, od którego
	// kopiuje go unpack_<unia>_as_<wariant> (wyrównanie unii po tagu).
	const tagWord = Math.floor(root.tagOffset / 4);
	const tagShift = (root.tagOffset % 4) * 8;
	const tagBits = root.tagSize * 8;
	out.push({
		name: `${name}_tag`,
		kind: "tag",
		path: [],
		type: "u32",
		code: `fn ${name}_tag(${params()}) -> u32 {\n\treturn extractBits(${at(`${tagWord}u`)}, ${tagShift}u, ${tagBits}u);\n}`,
	});
	const align = root.align || 1;
	const payloadWord = Math.floor((Math.ceil((root.tagOffset + root.tagSize) / align) * align) / 4);
	for (const variant of root.variants) {
		if (variant.type.kind !== "reference") continue;
		const vt = types.get(variant.type.name) as any;
		if (vt?.kind !== "struct") continue;
		const snake = toSnakeCase(vt.name);
		struct(vt, payloadWord, `${name}_${snake}`, `${name}_set_${snake}`, 0, [], vt.name);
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
			if (needs.some((fn) => !new RegExp(`\\bfn\\s+${fn}\\b`).test(helpers))) continue;
			parts.push(accessor.code);
		}
	}
	return parts.join("\n\n");
}
