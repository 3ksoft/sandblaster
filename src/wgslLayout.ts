/**
 * How the bytes of a LayoutPlan map onto WGSL words, bits and types.
 *
 * Everything that turns a field into shader code goes through here: the pack/unpack helpers
 * (wgslEmit.ts), the per-field accessors (accessors.ts) and the binding declarations (linker.ts).
 * They address the same buffers, so they have to agree to the bit, with each other and with the
 * CPU codecs that follow the same plan.
 *
 * Sizes and array strides always come from the plan. Adding them up again here is how `vec3f[]`
 * once ended up 12 bytes apart in WGSL and 16 on the CPU.
 */
import type { Field, FieldPlan, LayoutPlan, TypePlan } from "@schema-pop/schema";

type ArrayField = Extract<Field, { kind: "array" }>;
type StructPlan = Extract<TypePlan, { kind: "struct" }>;

/** Where a value starts, counted from the start of the buffer element (or of a helper's `raw`). */
export interface Place {
	/** The fixed part, in bits. */
	bit: number;
	/** What the loops around the value add: a WGSL index and the bytes one step moves by. */
	steps: readonly { index: string; bytes: number }[];
}

/** WGSL expression (also assignable) for the word at the given index. */
export type WordAt = (index: string) => string;

/** One member of an emitted WGSL struct; `size` is set when it needs an `@size` attribute. */
export interface StructMember {
	name: string;
	type: string;
	size?: number;
}

export function toSnakeCase(str: string): string {
	return str
		.replace(/([a-z0-9])([A-Z])/g, "$1_$2")
		.replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
		.replace(/[-\s]+/g, "_")
		.toLowerCase();
}

export const wordsFor = (bytes: number): number => Math.max(1, Math.ceil(bytes / 4));

/** WGSL type of `words` raw words. */
export const rawType = (words: number): string => (words === 1 ? "u32" : `array<u32, ${words}>`);

/** Words of a value declared as `rawType(words)`: a single word is a plain `u32`, not an array. */
export const wordsOf = (name: string, words: number): WordAt =>
	(index) => (words === 1 ? name : `${name}[${index}]`);

export const START: Place = { bit: 0, steps: [] };

export const moved = (place: Place, bytes: number): Place => ({ ...place, bit: place.bit + bytes * 8 });

/** Place of a struct field when the struct itself starts at `base`. */
export const fieldPlace = (field: FieldPlan, base: Place = START): Place =>
	({ ...base, bit: base.bit + field.offset * 8 + (field.bitOffset || 0) });

export const arrayLength = (f: ArrayField): number => f.exactLength || f.maxLength || 0;

/** Bytes from the tag at the start of a union to the variant's fields. */
export function payloadOffset(union: Extract<TypePlan, { kind: "union" }>): number {
	return roundUp(union.tagOffset + union.tagSize, union.align || 1);
}

const roundUp = (n: number, step: number): number => Math.ceil(n / step) * step;
const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

const stepped = (place: Place, index: string, bytes: number): Place =>
	({ ...place, steps: [...place.steps, { index, bytes }] });

/** Largest of 1, 2 and 4 that divides every byte address the place can take. */
const alignmentOf = (place: Place): number =>
	place.steps.reduce((step, { bytes }) => gcd(step, bytes), gcd(4, Math.floor(place.bit / 8)));

/** Can a value of that many bits start here without running into the next word, on every step? */
function fitsInWord(place: Place, bits: number): boolean {
	const step = place.steps.reduce((all, { bytes }) => gcd(all, bytes), 4) * 8;
	return (place.bit % step) + 32 - step + bits <= 32;
}

/** Word index and shift within that word. A place that moves by less than a word needs both at run time. */
function slotOf(place: Place): { index: string; shift: string } {
	const offset = (fixed: number, unit: number): string => {
		const steps = place.steps.map(({ index, bytes }) => (bytes === unit ? index : `(${index} * ${bytes / unit}u)`));
		return [...(fixed > 0 || steps.length === 0 ? [`${fixed}u`] : []), ...steps].join(" + ");
	};
	if (place.steps.every(({ bytes }) => bytes % 4 === 0)) {
		return { index: offset(Math.floor(place.bit / 32), 4), shift: `${place.bit % 32}u` };
	}
	const byte = offset(place.bit / 8, 1);
	return { index: `(${byte}) / 4u`, shift: `((${byte}) % 4u) * 8u` };
}

function assertInWord(place: Place, bits: number): void {
	if (fitsInWord(place, bits)) return;
	throw new Error(`A ${bits}-bit value at byte ${place.bit / 8} crosses a word boundary; WGSL can only address it whole.`);
}

/** `bits` bits at `place`; a signed value has its sign bit extended to the whole word. */
export function readBits(place: Place, bits: number, at: WordAt, signed = false): string {
	assertInWord(place, bits);
	const { index, shift } = slotOf(place);
	if (bits === 32) return at(index);
	return `extractBits(${signed ? `bitcast<i32>(${at(index)})` : at(index)}, ${shift}, ${bits}u)`;
}

/** Assignment of the low `bits` bits of `value` at `place`; the rest of the word stays as it was. */
export function writeBits(place: Place, bits: number, value: string, at: WordAt): string {
	assertInWord(place, bits);
	const { index, shift } = slotOf(place);
	const word = at(index);
	return bits === 32 ? `${word} = ${value};` : `${word} = insertBits(${word}, ${value}, ${shift}, ${bits}u);`;
}

const indent = (lines: readonly string[]): string[] => lines.map((line) => `\t${line}`);
const block = (head: string, lines: readonly string[]): string[] => [`${head}{`, ...indent(lines), "}"];
const loop = (index: string, count: number, lines: readonly string[]): string[] =>
	block(`for (var ${index} = 0u; ${index} < ${count}u; ${index}++) `, lines);

interface Span {
	place: Place;
	at: WordAt;
}

/**
 * Statements that copy `bytes` bytes and leave the bits around them alone. Whole words when both
 * sides are word-aligned, otherwise the largest pieces that never cross a word.
 */
export function copyBytes(bytes: number, from: Span, to: Span, depth = 0): string[] {
	const piece = gcd(alignmentOf(from.place), alignmentOf(to.place));
	const move = (size: number, a: Place, b: Place): string =>
		writeBits(b, size * 8, readBits(a, size * 8, from.at), to.at);
	const whole = Math.floor(bytes / piece);
	const rest = bytes % piece;
	const j = `j_${depth}`;
	const lines = whole > 1
		? loop(j, whole, [move(piece, stepped(from.place, j, piece), stepped(to.place, j, piece))])
		: whole === 1 ? [move(piece, from.place, to.place)] : [];
	if (rest > 0) lines.push(move(rest, moved(from.place, whole * piece), moved(to.place, whole * piece)));
	return lines;
}

const isAtomic = (f: Field): boolean => (f as { atomic?: boolean }).atomic === true;

/** Two to four plain numbers become a WGSL vector. */
const isVector = (f: ArrayField): boolean =>
	f.item.kind === "primitive" && !isAtomic(f.item)
	&& arrayLength(f) >= 2 && arrayLength(f) <= 4;

/** Bits a number takes in memory. WGSL has nothing wider than a word, so u64 keeps its low one. */
const scalarBits = (f: Extract<Field, { kind: "primitive" }>): number => Math.min(32, f.bitSize || f.size * 8);

export class WgslLayout {
	readonly types: ReadonlyMap<string, TypePlan>;

	constructor(plan: LayoutPlan) {
		this.types = new Map(plan.types.map((type) => [type.name, type]));
	}

	/** Such a type can't be passed by value, so it is bound as a WGSL struct even when packed. */
	hasAtomics(type: TypePlan | undefined, seen = new Set<string>()): boolean {
		if (!type || seen.has(type.name)) return false;
		seen.add(type.name);
		const inField = (f: Field): boolean => {
			if (isAtomic(f)) return true;
			if (f.kind === "reference") return this.hasAtomics(this.types.get(f.name), seen);
			if (f.kind === "array") return inField(f.item);
			if (f.kind === "optional") return inField(f.inner);
			return false;
		};
		if (type.kind === "struct") return type.fields.some((field) => inField(field.type));
		return type.kind === "alias" && inField(type.type as Field);
	}

	/** Element type of a packed binding. */
	packedElementType(type: TypePlan): string {
		if (type.kind === "enum" || type.kind === "union") return type.name;
		if (type.kind === "struct" && this.hasAtomics(type)) return type.name;
		return rawType(wordsFor(type.paddedSize));
	}

	/** Type a shader works with: what a getter returns and a struct member declares. */
	valueType(f: Field): string {
		if (f.kind === "primitive") {
			if (isAtomic(f)) return `atomic<${(f as { binaryType?: string }).binaryType || "u32"}>`;
			if (f.name === "f32") return "f32";
			// Includes booleans: `bool` is not host-shareable, so they are a u32 of 0 or 1.
			return f.name === "i32" || f.name === "i16" || f.name === "i8" ? "i32" : "u32";
		}
		if (f.kind === "reference") return f.name;
		// Raw words: an anonymous struct has no name to declare it under, and the names of its
		// fields are local, so two different ones could collide.
		if (f.kind === "inlineStruct") return rawType(this.wordsIn(f));
		if (f.kind === "array" && isVector(f)) return `vec${arrayLength(f)}<${this.valueType(f.item)}>`;
		if (f.kind === "array") return `array<${this.valueType(f.item)}, ${arrayLength(f)}>`;
		return "u32";
	}

	/** Members of the WGSL struct emitted for `type`. */
	structMembers(type: StructPlan): StructMember[] {
		const fields = type.fields.filter((field) => field.type.kind !== "unit");
		if (!this.hasAtomics(type)) {
			return fields.map((field) => ({ name: field.name, type: this.valueType(field.type) }));
		}
		// Bound directly, so WGSL has to put every member where the plan does.
		const types = fields.map((field) => this.storageType(field.type, field.offset));
		const own = types.map((name) => this.wgslSize(name));
		const structAlign = Math.max(4, ...own.map(({ align }) => align));
		return fields.map((field, k) => {
			const next = fields[k + 1]?.offset ?? type.paddedSize;
			const natural = roundUp(field.offset + own[k]!.size, own[k + 1]?.align ?? structAlign);
			const member = { name: field.name, type: types[k]! };
			return natural === next ? member : { ...member, size: next - field.offset };
		});
	}

	/**
	 * Member type inside a struct with atomics. References to other structs and aliases are raw
	 * words there: their shader form need not have the layout of the plan. Every address the member
	 * can take is a multiple of `address`.
	 */
	private storageType(f: Field, address: number): string {
		if (f.kind === "reference") {
			const type = this.types.get(f.name);
			if (type?.kind !== "struct" && type?.kind !== "alias") return this.valueType(f);
			if (this.hasAtomics(type)) return this.valueType(f);
			// An alias of a whole word (`_buffer_N = f32`) already has the layout of the plan.
			const target = type.kind === "alias" ? type.type as Field : undefined;
			if (target?.kind === "primitive" && target.size === 4 && !target.name.startsWith("bool")) return this.valueType(f);
			return rawType(wordsFor(type.size));
		}
		if (f.kind !== "array") return this.valueType(f);
		const length = arrayLength(f);
		const stride = this.strideOf(f);
		// Bytes and shorts have no array of their own in WGSL.
		if (stride % 4 !== 0) return rawType(wordsFor(length * stride));
		if (isVector(f)) {
			// `f32[] == 3` may start at any word in the plan, a WGSL vec3 only at every fourth one.
			const vector = this.valueType(f);
			return address % this.wgslSize(vector).align === 0 ? vector : `array<${this.valueType(f.item)}, ${length}>`;
		}
		const item = this.storageType(f.item, gcd(address, stride));
		const { size, align } = this.wgslSize(item);
		return `array<${roundUp(size, align) === stride ? item : rawType(stride / 4)}, ${length}>`;
	}

	/** Size and alignment WGSL gives a type it was told nothing else about. */
	wgslSize(type: string): { size: number; align: number } {
		const vector = type.match(/^vec([234])</);
		if (vector) {
			const length = Number(vector[1]);
			return { size: length * 4, align: length === 2 ? 8 : 16 };
		}
		const array = type.match(/^array<(.*), (\d+)>$/);
		if (array) {
			const item = this.wgslSize(array[1]!);
			return { size: Number(array[2]) * roundUp(item.size, item.align), align: item.align };
		}
		const plan = this.types.get(type);
		if (plan?.kind === "alias") return this.wgslSize(this.valueType(plan.type as Field));
		if (plan?.kind === "union") return { size: wordsFor(plan.paddedSize) * 4, align: 4 };
		if (plan?.kind !== "struct") return { size: 4, align: 4 };
		let end = 0;
		let structAlign = 4;
		for (const member of this.structMembers(plan)) {
			const { size, align } = this.wgslSize(member.type);
			end = roundUp(end, align) + (member.size ?? size);
			structAlign = Math.max(structAlign, align);
		}
		return { size: roundUp(end, structAlign), align: structAlign };
	}

	/** Bytes the value itself takes; the next one in an array may start later (`vec3f`: 12 of 16). */
	private sizeOf(f: Field): number {
		if (f.kind === "reference") return this.types.get(f.name)?.size ?? 4;
		if (f.kind === "array") return f.size ?? arrayLength(f) * this.strideOf(f);
		return (f as { size?: number }).size ?? 4;
	}

	private strideOf(f: ArrayField): number {
		return f.stride ?? this.sizeOf(f.item);
	}

	/** Words of the value while it is on its way between a buffer and pack/unpack. */
	private wordsIn(f: Field): number {
		const type = f.kind === "reference" ? this.types.get(f.name) : f as { paddedSize?: number; size?: number };
		return wordsFor(type?.paddedSize ?? type?.size ?? 4);
	}

	/** How a value longer than a number is handled: as raw words or through its pack/unpack helper. */
	private rawKind(f: Field): "words" | "helper" | null {
		if (f.kind === "inlineStruct") return "words";
		if (f.kind !== "reference") return null;
		return this.types.get(f.name)?.kind === "union" ? "words" : "helper";
	}

	private isEnum(f: Field): f is Extract<Field, { kind: "reference" }> {
		return f.kind === "reference" && this.types.get(f.name)?.kind === "enum";
	}

	/** The value as a single expression, or null when reading it takes statements. */
	readExpression(f: Field, place: Place, at: WordAt): string | null {
		if (f.kind === "primitive") {
			const type = this.valueType(f);
			const bits = scalarBits(f);
			return `${bits === 32 ? `bitcast<${type}>` : type}(${readBits(place, bits, at, type === "i32" && bits < 32)})`;
		}
		if (this.isEnum(f)) return `${f.name}(${readBits(place, this.sizeOf(f) * 8, at)})`;
		if (f.kind === "array" && isVector(f)) {
			const items = Array.from({ length: arrayLength(f) }, (_, k) =>
				this.readExpression(f.item, moved(place, k * this.strideOf(f)), at));
			return `${this.valueType(f)}(${items.join(", ")})`;
		}
		const kind = this.rawKind(f);
		const bits = this.sizeOf(f) * 8;
		if (!kind || this.wordsIn(f) > 1 || !fitsInWord(place, bits)) return null;
		const raw = readBits(place, bits, at);
		return kind === "words" ? raw : `unpack_words_to_${toSnakeCase((f as { name: string }).name)}(${raw})`;
	}

	/** Statements that read the value at `place` into `target`, a variable that starts out zeroed. */
	read(f: Field, place: Place, target: string, at: WordAt, depth = 0): string[] {
		const value = this.readExpression(f, place, at);
		if (value !== null) return [`${target} = ${value};`];
		if (f.kind === "array") {
			const i = `i_${depth}`;
			return loop(i, arrayLength(f), this.read(f.item, stepped(place, i, this.strideOf(f)), `${target}[${i}]`, at, depth + 1));
		}
		const kind = this.rawKind(f);
		if (!kind) return [];
		const words = this.wordsIn(f);
		const copyTo = (name: string): string[] =>
			copyBytes(this.sizeOf(f), { place, at }, { place: START, at: wordsOf(name, words) }, depth);
		if (kind === "words") return copyTo(target);
		return block("", [
			`var tmp: ${rawType(words)};`,
			...copyTo("tmp"),
			`${target} = unpack_words_to_${toSnakeCase((f as { name: string }).name)}(tmp);`,
		]);
	}

	/** Statements that write `source` at `place` and leave everything around it alone. */
	write(f: Field, place: Place, source: string, at: WordAt, depth = 0): string[] {
		if (f.kind === "primitive") {
			const bits = scalarBits(f);
			return [writeBits(place, bits, `${bits === 32 ? "bitcast<u32>" : "u32"}(${source})`, at)];
		}
		if (this.isEnum(f)) return [writeBits(place, this.sizeOf(f) * 8, `u32(${source})`, at)];
		if (f.kind === "array" && isVector(f)) {
			return Array.from({ length: arrayLength(f) }, (_, k) =>
				this.write(f.item, moved(place, k * this.strideOf(f)), `${source}.${"xyzw"[k]}`, at)).flat();
		}
		if (f.kind === "array") {
			const i = `i_${depth}`;
			return loop(i, arrayLength(f), this.write(f.item, stepped(place, i, this.strideOf(f)), `${source}[${i}]`, at, depth + 1));
		}
		const kind = this.rawKind(f);
		if (!kind) return [];
		const words = this.wordsIn(f);
		const bytes = this.sizeOf(f);
		const raw = kind === "words" ? source : `pack_${toSnakeCase((f as { name: string }).name)}_to_words(${source})`;
		if (words === 1 && fitsInWord(place, bytes * 8)) return [writeBits(place, bytes * 8, raw, at)];
		const copyFrom = (name: string): string[] =>
			copyBytes(bytes, { place: START, at: wordsOf(name, words) }, { place, at }, depth);
		return kind === "words" ? copyFrom(source) : block("", [`let tmp = ${raw};`, ...copyFrom("tmp")]);
	}
}
