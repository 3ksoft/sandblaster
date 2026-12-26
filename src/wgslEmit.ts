// Emiter WGSL nad planem layoutu: deklaracje typów, stałe i helpery pack/unpack. Plan pochodzi ze
// schema-pop i jest tu tylko do odczytu — offsety, rozmiary i kroki tablic czyta z niego także CPU
// (ts:codec, C#, Rust), więc emiter może zmienić zapis w WGSL, ale nie położenie bajtów.
// Jak bajty planu mają się do słów i typów WGSL, wie wyłącznie wgslLayout.ts.
import type { Field, LayoutPlan, TypePlan } from "@schema-pop/schema";
import { WGSL_PREDECLARED_ALIASES } from "@schema-pop/schema";
import {
	arrayLength,
	copyBytes,
	fieldPlace,
	moved,
	payloadOffset,
	rawType,
	readBits,
	START,
	toSnakeCase,
	WgslLayout,
	wordsFor,
	wordsOf,
	writeBits,
} from "./wgslLayout";

export interface WgslSource {
	/** Aliasy, structy i stałe. */
	types: string;
	/** Funkcje pack/unpack i gettery tagów unii. */
	helpers: string;
}

/** Pole bez stałego rozmiaru w pamięci (string bez limitu, mapa, any) — nie da się go wyemitować. */
function isRichField(f: Field): boolean {
	if (f.kind === "any" || f.kind === "map") return true;
	if (f.kind === "primitive") return !f.size;
	if (f.kind === "array") return isRichField(f.item);
	if (f.kind === "optional") return isRichField(f.inner);
	if (f.kind === "inlineStruct") return f.fields.some((fp) => isRichField(fp.type));
	return false;
}

function isRichType(t: TypePlan): boolean {
	if (t.kind === "struct") return t.fields.some((f) => isRichField(f.type));
	if (t.kind === "union") return t.variants.some((v) => isRichField(v.type as Field));
	if (t.kind === "alias") return isRichField(t.type);
	return false;
}

export interface WgslHelpers {
	/** Wszystkie helpery (po odfiltrowaniu przekraczających limit MAX_BY_VALUE_BYTES). */
	all: string;
	/** Tylko helpery wołane (bezpośrednio lub pośrednio) w `code`. */
	onlyUsedIn(code: string): string;
}

/**
 * Emiter samych helperów z możliwością przycięcia do faktycznie wołanych w shaderze.
 */
export function emitWgslHelpers(plan: LayoutPlan): WgslHelpers {
	const layout = new WgslLayout(plan);
	const available = collectHelpers(plan, layout);
	const byName = new Map(available.map((h) => [h.name, h]));
	return {
		all: available.map((h) => h.code).join(""),
		onlyUsedIn(code: string): string {
			const needed = new Set<string>();
			for (const match of code.matchAll(/\b([a-zA-Z_]\w*)\s*\(/g)) {
				const name = match[1]!;
				if (byName.has(name)) needed.add(name);
			}
			const queue = [...needed];
			while (queue.length > 0) {
				const helper = byName.get(queue.pop()!);
				if (!helper) continue;
				for (const call of helper.calls) {
					if (byName.has(call) && !needed.has(call)) {
						needed.add(call);
						queue.push(call);
					}
				}
			}
			return available.filter((h) => needed.has(h.name)).map((h) => h.code).join("");
		},
	};
}

/**
 * Oba kawałki powstają zawsze razem: plan typów i plan helperów to w linkerze zwykle dwa różne
 * plany, więc woła emiter dwa razy i bierze z każdego swoją część.
 */
export function emitWgsl(plan: LayoutPlan): WgslSource {
	const layout = new WgslLayout(plan);
	return { types: emitTypes(plan, layout), helpers: emitHelpers(plan, layout) };
}

/** `const SMB_x: u32 = n;` for every symbol of the plan. */
function emitSymbols(plan: LayoutPlan, layout: WgslLayout): string {
	// Literal symbols have plan-global identity in WGSL. The analyzer only
	// preserves provenance (`symbol`); this emitter owns target-specific
	// dedupe/indexing so schema-pop's exporters keep their enum-local ordinals.
	const symbolNames: string[] = [];
	const seenSymbols = new Set<string>();
	const addSymbol = (symbol?: string) => {
		if (symbol === undefined || seenSymbols.has(symbol)) return;
		seenSymbols.add(symbol);
		symbolNames.push(symbol);
	};
	const symbolOf = (value: unknown): string | undefined => {
		const symbol = (value as { symbol?: unknown } | null)?.symbol;
		return typeof symbol === "string" ? symbol : undefined;
	};
	const collectFieldSymbols = (field: Field): void => {
		if (field.kind === "reference") {
			const ref = layout.types.get(field.name);
			if (ref?.kind === "enum") {
				for (const variant of ref.variants) addSymbol(symbolOf(variant));
			}
			return;
		}
		if (field.kind === "array") collectFieldSymbols(field.item);
		else if (field.kind === "optional") collectFieldSymbols(field.inner);
		else if (field.kind === "inlineStruct") {
			for (const nested of field.fields) collectFieldSymbols(nested.type);
		}
	};

	// Prefer semantic/user-visible types for encounter order; synthesized
	// enums are dependencies and may be topologically placed before them.
	for (const t of plan.types) {
		if (t.kind === "enum" && t.synthetic) continue;
		if (t.kind === "enum") {
			for (const variant of t.variants) addSymbol(symbolOf(variant));
		} else if (t.kind === "struct") {
			for (const field of t.fields) collectFieldSymbols(field.type);
		} else if (t.kind === "union") {
			for (const variant of t.variants) addSymbol(symbolOf(variant));
		} else if (t.kind === "alias") {
			collectFieldSymbols(t.type);
		}
	}
	// Defensive fallback for a synthesized symbol enum not reachable from a
	// user-visible field/type.
	for (const t of plan.types) {
		if (t.kind !== "enum" || !t.synthetic) continue;
		for (const variant of t.variants) addSymbol(symbolOf(variant));
	}
	if (plan.autoSort) symbolNames.sort((a, b) => a.localeCompare(b));
	if (symbolNames.length > 256) {
		throw new Error(
			`WGSL global symbol registry has ${symbolNames.length} entries; ` +
			"current symbol fields are u8-backed and support at most 256 symbols",
		);
	}

	let code = "";
	const usedNames = new Set<string>();
	for (const [id, symbol] of symbolNames.entries()) {
		let name = `SMB_${symbol.replace(/[^a-zA-Z0-9_]/g, "_") || "symbol"}`;
		if (usedNames.has(name)) name = `${name}_${id}`;
		usedNames.add(name);
		code += `const ${name}: u32 = ${id}u;\n`;
	}
	return code && `${code}\n`;
}

function emitTypes(plan: LayoutPlan, layout: WgslLayout): string {
	let code = emitSymbols(plan, layout);
	for (const t of plan.types) {
		if (isRichType(t)) continue;

		if (t.kind === "enum") {
			const underlying = t.underlyingType === "i32" ? "i32" : "u32";
			const suffix = underlying === "u32" ? "u" : "";
			code += `alias ${t.name} = ${underlying};\n`;
			// Enum-local ordinal, tak jak w każdym innym exporterze. Wartość
			// musi być identyczna po obu stronach magistrali — CPU zapisuje
			// `variant.value`, więc shader musi porównywać z tym samym.
			// Globalny rejestr SMB_* jest emitowany osobno i służy do innych
			// celów; podstawiony tutaj rozjeżdżał WGSL z TS i psuł
			// indeksowanie tablic materiałów (SolidType_rock == 37 przy
			// tablicy o 9 pozycjach).
			for (const v of t.variants) {
				code += `const ${t.name}_${v.name}: ${t.name} = ${v.value}${suffix};\n`;
			}
			code += `\n`;
		}

		if (t.kind === "alias" && !WGSL_PREDECLARED_ALIASES.has(t.name as any)) {
			code += `alias ${t.name} = ${layout.valueType(t.type as Field)};\n\n`;
			if (t.type.kind === "array") {
				const len = arrayLength(t.type);
				if (len > 0) code += `const ${toSnakeCase(t.name).toUpperCase()}_LEN: u32 = ${len}u;\n\n`;
			}
		}

		if (t.kind === "struct") {
			code += `struct ${t.name} {\n`;
			for (const { name, type, size } of layout.structMembers(t)) {
				code += `\t${size === undefined ? "" : `@size(${size}) `}${name}: ${type},\n`;
			}
			code += `};\n\n`;
			for (const f of t.fields) {
				if (f.type.kind !== "array") continue;
				const len = arrayLength(f.type);
				if (len > 0) {
					code += `const ${toSnakeCase(t.name).toUpperCase()}_${f.name.toUpperCase()}_LEN: u32 = ${len}u;\n`;
				}
			}
			code += `\n`;
		}

		if (t.kind === "union") code += `alias ${t.name} = ${rawType(wordsFor(t.paddedSize))};\n\n`;
	}
	return code;
}

/**
 * Limit for a pack/unpack helper: every type it takes or returns, and all its `var`s together
 * (loop counters included). WGSL only guarantees 8192 bytes of function-space variables per
 * function, and an implementation may reject the whole module over an uncalled function that
 * exceeds its limit (Tint in Chromium 159: "result type size exceeds maximum allowed (32768)").
 */
const MAX_BY_VALUE_BYTES = 8192;

/** A generated helper, kept apart until the ones above the limit are known. */
interface Helper {
	name: string;
	code: string;
	/** Helpers its body calls. */
	calls: string[];
}

/** Funkcje odczytu i zapisu surowych słów dla wszystkich typów, które da się podać przez wartość. */
function emitHelpers(plan: LayoutPlan, layout: WgslLayout): string {
	return collectHelpers(plan, layout).map((h) => h.code).join("");
}

function collectHelpers(plan: LayoutPlan, layout: WgslLayout): Helper[] {
	const helpers: Helper[] = [];
	const oversized = new Set<string>();
	/**
	 * `byValue` to rozmiary parametru i wyniku, `vars` to rozmiar `out` / `tmp` w ciele. Liczniki
	 * pętli dolicza sam, bo limit WGSL obejmuje wszystkie zmienne funkcji.
	 */
	const addHelper = (name: string, signature: string, body: string[], byValue: number[], vars = 0) => {
		const code = body.map((line) => `\t${line}\n`).join("");
		const counters = code.match(/\bfor \(var /g)?.length ?? 0;
		if (Math.max(...byValue, vars + counters * 4) > MAX_BY_VALUE_BYTES) oversized.add(name);
		helpers.push({
			name,
			code: `fn ${name}${signature} {\n${code}}\n\n`,
			calls: code.match(/\b(?:un)?pack_\w+(?=\()/g) ?? [],
		});
	};

	for (const t of plan.types) {
		// Wyjątek WGSL: typy z atomikami nie mogą być zwracane/przekazywane przez wartość w funkcjach.
		if (layout.hasAtomics(t)) continue;

		if (t.kind === "struct" || (t.kind === "alias" && !WGSL_PREDECLARED_ALIASES.has(t.name as any))) {
			const snake = toSnakeCase(t.name);
			const words = wordsFor(t.paddedSize);
			const raw = rawType(words);
			const valueBytes = layout.wgslSize(t.name).size;
			const byValue = [words * 4, valueBytes];
			const parts = t.kind === "alias"
				? [{ type: t.type as Field, place: START, member: "" }]
				: t.fields.map((f) => ({ type: f.type, place: fieldPlace(f), member: `.${f.name}` }));

			addHelper(`unpack_words_to_${snake}`, `(raw: ${raw}) -> ${t.name}`, [
				`var out: ${t.name};`,
				...parts.flatMap(({ type, place, member }) => layout.read(type, place, `out${member}`, wordsOf("raw", words))),
				"return out;",
			], byValue, valueBytes);
			addHelper(`unpack_${snake}`, `(raw: ${raw}) -> ${t.name}`, [`return unpack_words_to_${snake}(raw);`], byValue);

			// Bitfieldy i insertBits potrzebują czystego bufora. WGSL zeruje `var` bez inicjalizatora.
			addHelper(`pack_${snake}_to_words`, `(unpacked: ${t.name}) -> ${raw}`, [
				`var out: ${raw};`,
				...parts.flatMap(({ type, place, member }) => layout.write(type, place, `unpacked${member}`, wordsOf("out", words))),
				"return out;",
			], byValue, words * 4);
			addHelper(`pack_${snake}`, `(unpacked: ${t.name}) -> ${raw}`, [`return pack_${snake}_to_words(unpacked);`], byValue);
		}

		// Dla unii zawsze powstają get_tag oraz pack/unpack wariantów.
		if (t.kind === "union") {
			const snake = toSnakeCase(t.name);
			const words = wordsFor(t.paddedSize);
			const raw = rawType(words);
			const tagPlace = moved(START, t.tagOffset);
			const payload = moved(START, payloadOffset(t));

			addHelper(`get_${snake}_tag`, `(val: ${raw}) -> u32`, [
				`return ${readBits(tagPlace, t.tagSize * 8, wordsOf("val", words))};`,
			], [words * 4]);

			for (const [i, v] of t.variants.entries()) {
				if (v.type.kind !== "reference") continue;
				const variant = layout.types.get(v.type.name);
				if (variant?.kind !== "struct") continue;

				const variantSnake = toSnakeCase(variant.name);
				const variantWords = wordsFor(variant.paddedSize);
				const byValue = [words * 4, variantWords * 4, layout.wgslSize(variant.name).size];

				const single = layout.readExpression(v.type, payload, wordsOf("val", words));
				addHelper(`unpack_${snake}_as_${variantSnake}`, `(val: ${raw}) -> ${variant.name}`, single ? [`return ${single};`] : [
					`var tmp: ${rawType(variantWords)};`,
					...copyBytes(
						variant.size,
						{ place: payload, at: wordsOf("val", words) },
						{ place: START, at: wordsOf("tmp", variantWords) },
					),
					`return unpack_words_to_${variantSnake}(tmp);`,
				], byValue, variantWords * 4);

				// Ten sam ordinal co tsCodec zapisuje po stronie CPU — tag jest
				// odczytywany z pamięci współdzielonej, więc nie może być
				// numerowany inaczej dla WGSL.
				const tagValue = v.tag ?? i + 1;
				addHelper(`pack_${snake}_from_${variantSnake}`, `(unpacked: ${variant.name}) -> ${raw}`, [
					`var out: ${raw};`,
					...layout.write(v.type, payload, "unpacked", wordsOf("out", words)),
					writeBits(tagPlace, t.tagSize * 8, `${tagValue}u`, wordsOf("out", words)),
					"return out;",
				], byValue, words * 4);
			}
		}
	}

	// Helper, który woła pominięty, też odpada, i tak aż do końca łańcucha wywołań.
	for (let size = -1; size !== oversized.size; ) {
		size = oversized.size;
		for (const h of helpers) if (h.calls.some((call) => oversized.has(call))) oversized.add(h.name);
	}
	return helpers.filter((h) => !oversized.has(h.name));
}
