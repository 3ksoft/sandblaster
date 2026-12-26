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
type NumberField = Extract<Field, { kind: "primitive" }>;
type StructPlan = Extract<TypePlan, { kind: "struct" }>;

/** Where a value starts, counted from the start of the buffer element (or of a helper's `raw`). */
export interface Place {
	/** The fixed part, in bits. */
	bit: number;
	/** What the loops around the value add: a WGSL index and the bytes one step moves by. */
	steps: readonly { index: string; bytes: number }[];
}

/** A run of raw words, and how a shader gets at one of them. */
export interface Words {
	/** The word itself. Atomic words can only be pointed at; plain ones are also values. */
	at: (index: string) => string;
	/** Expression with the word's value. */
	read: (index: string) => string;
	/** Statement that replaces the word. */
	write: (index: string, value: string) => string;
	atomic: boolean;
}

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

/** Longest value read as a list of words. Above it the source would grow more than the loop costs. */
const MAX_INLINE_WORDS = 64;

export const wordsFor = (bytes: number): number => Math.max(1, Math.ceil(bytes / 4));

/** WGSL type of `words` raw words. */
export function rawType(words: number, atomic = false): string {
	const word = atomic ? "atomic<u32>" : "u32";
	return words === 1 ? word : `array<${word}, ${words}>`;
}

/** Words of a value declared as `rawType(words, atomic)`: a single word is not an array there. */
export function wordsOf(name: string, words: number, atomic = false): Words {
	const at = (index: string): string => (words === 1 ? name : `${name}[${index}]`);
	return atomic
		? { at, atomic, read: (index) => `atomicLoad(&${at(index)})`, write: (index, value) => `atomicStore(&${at(index)}, ${value});` }
		: { at, atomic, read: at, write: (index, value) => `${at(index)} = ${value};` };
}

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
	place.bit % 8 !== 0
		? 0
		: place.steps.reduce((step, { bytes }) => gcd(step, bytes), gcd(4, place.bit / 8));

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

/** WGSL index of the whole word at `place`. */
export function wordIndex(place: Place): string {
	assertInWord(place, 32);
	return slotOf(place).index;
}

/** `bits` bits at `place`; a signed value has its sign bit extended to the whole word. */
export function readBits(place: Place, bits: number, words: Words, signed = false): string {
	assertInWord(place, bits);
	const { index, shift } = slotOf(place);
	const word = words.read(index);
	if (bits === 32) return word;
	return `extractBits(${signed ? `bitcast<i32>(${word})` : word}, ${shift}, ${bits}u)`;
}

/** Statement that writes the low `bits` bits of `value` at `place`; the rest of the word stays as it was. */
export function writeBits(place: Place, bits: number, value: string, words: Words): string {
	assertInWord(place, bits);
	const { index, shift } = slotOf(place);
	if (bits === 32) return words.write(index, value);
	// Reading the word and writing it back would undo what another invocation did to its other bits.
	if (words.atomic) throw new Error(`A ${bits}-bit value can't be written into an atomic word on its own.`);
	return words.write(index, `insertBits(${words.read(index)}, ${value}, ${shift}, ${bits}u)`);
}

const indent = (lines: readonly string[]): string[] => lines.map((line) => `\t${line}`);
const block = (head: string, lines: readonly string[]): string[] => [`${head}{`, ...indent(lines), "}"];
const loop = (index: string, count: number, lines: readonly string[]): string[] =>
	block(`for (var ${index} = 0u; ${index} < ${count}u; ${index}++) `, lines);

interface Span {
	place: Place;
	at: Words;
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

export const isAtomic = (f: Field): f is NumberField => (f as { atomic?: boolean }).atomic === true;

/** Two to four plain numbers become a WGSL vector. */
const isVector = (f: ArrayField): boolean =>
	f.item.kind === "primitive" && !isAtomic(f.item)
	&& arrayLength(f) >= 2 && arrayLength(f) <= 4;

/** An array a shader takes one element at a time, unlike a vector. */
export const isList = (f: Field): f is ArrayField => f.kind === "array" && !isVector(f);

/** Bits a number takes in memory. WGSL has nothing wider than a word, so u64 keeps its low one. */
const scalarBits = (f: NumberField): number => Math.min(32, f.bitSize || f.size * 8);

/** WGSL type of a number, also of one that is atomic in memory. */
export function numberType(f: NumberField): "f32" | "i32" | "u32" {
	const { atomic, binaryType, name: own } = f as { atomic?: boolean; binaryType?: string; name?: string };
	const name = atomic ? binaryType : own;
	if (name === "f32") return "f32";
	// Includes booleans: `bool` is not host-shareable, so they are a u32 of 0 or 1.
	return name === "i32" || name === "i16" || name === "i8" ? "i32" : "u32";
}

export class WgslLayout {
	readonly types: ReadonlyMap<string, TypePlan>;

	constructor(plan: LayoutPlan) {
		this.types = new Map(plan.types.map((type) => [type.name, type]));
	}

	/** Such a type can't be passed by value, so it has no pack/unpack helpers. */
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

	/**
	 * Element type of a packed binding. With atomics in it every word is an `atomic<u32>`, unless
	 * the binding is read-only: WGSL has no read-only atomics, and nothing changes there anyway.
	 */
	packedElementType(type: TypePlan, writable: boolean): string {
		if (type.kind === "enum" || type.kind === "union") return type.name;
		return rawType(wordsFor(type.paddedSize), writable && this.hasAtomics(type));
	}

	/**
	 * Path to the first value in `type` that shares a word with something else, or null. Such a
	 * value can't live in atomic words: see writeBits.
	 */
	narrowValue(type: TypePlan, path = type.name): string | null {
		if (type.kind === "alias") return this.narrowField(type.type as Field, path);
		// Enums and unions are written whole.
		if (type.kind !== "struct") return type.size % 4 === 0 ? null : path;
		for (const field of type.fields) {
			const narrow = this.narrowField(field.type, `${path}.${field.name}`);
			if (narrow) return narrow;
		}
		return null;
	}

	/** The same for the value of a field. */
	narrowField(f: Field, path: string): string | null {
		if (f.kind === "unit") return null;
		if (f.kind === "primitive") return scalarBits(f) < 32 ? path : null;
		if (f.kind === "array") return this.narrowField(f.item, `${path}[]`);
		const named = f.kind === "reference" ? this.types.get(f.name) : undefined;
		return named ? this.narrowValue(named, path) : this.sizeOf(f) % 4 === 0 ? null : path;
	}

	/**
	 * Why WGSL would read `type` from the wrong bytes when it is bound as a struct, or null. The CPU
	 * fills the buffer by the plan, so nothing else would report it.
	 */
	nativeMismatch(type: TypePlan, path = type.name): string | null {
		if (type.kind === "alias") return this.fieldMismatch(type.type as Field, path, false);
		if (type.kind !== "struct") return null;
		const fields = type.fields.filter((field) => field.type.kind !== "unit");
		const atomics = this.hasAtomics(type);
		let end = 0;
		let structAlign = 4;
		for (const [k, member] of this.structMembers(type).entries()) {
			const field = fields[k]!;
			const here = `${path}.${field.name}`;
			const own = this.wgslSize(member.type);
			const offset = roundUp(end, own.align);
			if (offset !== field.offset || field.bitOffset) {
				const bit = field.bitOffset ? `, bit ${field.bitOffset}` : "";
				return `${here} is at byte ${field.offset}${bit}, WGSL would put it at byte ${offset}`;
			}
			const inside = this.fieldMismatch(field.type, here, atomics);
			if (inside) return inside;
			end = offset + (member.size ?? own.size);
			structAlign = Math.max(structAlign, own.align);
		}
		const wgslBytes = roundUp(end, structAlign);
		if (fields.length > 0 && wgslBytes !== type.paddedSize) {
			return `${path} takes ${type.paddedSize} B in the plan, WGSL would give it ${wgslBytes} B`;
		}
		return null;
	}

	private fieldMismatch(f: Field, path: string, besideAtomics: boolean): string | null {
		if (f.kind === "primitive") {
			// An unsigned number has zeros after it, up to the next word. A negative one would need ones.
			const bits = scalarBits(f);
			return bits < 32 && numberType(f) === "i32" ? `${path} is a signed ${bits}-bit number, WGSL would read 32 bits` : null;
		}
		const named = f.kind === "reference" ? this.types.get(f.name) : undefined;
		if (named) {
			// Raw words there, see storageType.
			if (besideAtomics && named.kind === "struct" && !this.hasAtomics(named)) return null;
			return this.nativeMismatch(named, path);
		}
		if (f.kind !== "array" || besideAtomics) return null;
		const { size, align } = this.wgslSize(this.valueType(f.item));
		const stride = roundUp(size, align);
		if (stride !== this.strideOf(f)) {
			return `an element of ${path} takes ${this.strideOf(f)} B, WGSL would give it ${stride} B`;
		}
		return this.fieldMismatch(f.item, `${path}[]`, false);
	}

	/**
	 * What a field stands for when that is something a shader can't take whole: a list or an atomic,
	 * also behind an alias. Any other field comes back as it is.
	 */
	behindAlias(f: Field): Field {
		const type = f.kind === "reference" ? this.types.get(f.name) : undefined;
		if (type?.kind !== "alias") return f;
		const target = this.behindAlias(type.type as Field);
		return isAtomic(target) || isList(target) ? target : f;
	}

	/** Place of the element of `list` at a WGSL index. */
	elementPlace(list: ArrayField, place: Place, index: string): Place {
		return stepped(place, index, this.strideOf(list));
	}

	/** Type a shader works with: what a getter returns and a struct member declares. */
	valueType(f: Field): string {
		if (f.kind === "primitive") return isAtomic(f) ? `atomic<${numberType(f)}>` : numberType(f);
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
	readExpression(f: Field, place: Place, at: Words): string | null {
		if (f.kind === "primitive") {
			const type = numberType(f);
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
		const raw = kind && this.rawValue(f, place, at);
		return !raw || kind === "words" ? raw : `unpack_words_to_${toSnakeCase((f as { name: string }).name)}(${raw})`;
	}

	/**
	 * Raw words of the value as one expression, or null when copying them takes a loop. Tint makes
	 * the two equally fast; Firefox compiles the loop as written, several times slower.
	 */
	private rawValue(f: Field, place: Place, at: Words): string | null {
		const words = this.wordsIn(f);
		const bytes = this.sizeOf(f);
		if (words === 1) return fitsInWord(place, bytes * 8) ? readBits(place, bytes * 8, at) : null;
		if (words > MAX_INLINE_WORDS || alignmentOf(place) < 4) return null;
		const items = Array.from({ length: words }, (_, k) => {
			const left = Math.min(4, bytes - k * 4);
			return left > 0 ? readBits(moved(place, k * 4), left * 8, at) : "0u";
		});
		return `${rawType(words)}(${items.join(", ")})`;
	}

	/** Statements that read the value at `place` into `target`, a variable that starts out zeroed. */
	read(f: Field, place: Place, target: string, at: Words, depth = 0): string[] {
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
	write(f: Field, place: Place, source: string, at: Words, depth = 0): string[] {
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
