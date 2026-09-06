/**
 * Shader-IO location vocabulary.
 *
 * Builtin keywords (`vertex_index`, `builtin_position`, ...) come from
 * schema-pop's `wgsl` scope, but WGSL `@location(n)` inputs and outputs are a
 * *decoration* of a value type rather than a type of their own, so they cannot
 * live in that scope. Sandblaster does not ship a scope of its own either — a
 * package-level scope was deliberately dropped, because an engine binds exactly
 * one application scope.
 *
 * What remains is boilerplate: every application redeclares the same handful of
 * `wgsl.type(...).configure({ description: "@location(n)" })` aliases. These
 * helpers generate them, so the vocabulary is still spread into the
 * application's own scope and stays fully inferred.
 */

import { wgsl } from "@schema-pop/schema";
import type { Scope, Type } from "arktype";

type WgslDefinitions = typeof wgsl extends Scope<infer $> ? $ : never;

/** Name of a value type exported by schema-pop's `wgsl` scope. */
export type WgslTypeName = keyof WgslDefinitions & string;

/** Generated alias for one location/value-type pair, e.g. `location0_vec2f`. */
export type LocationAlias<
	I extends number = number,
	T extends WgslTypeName = WgslTypeName,
> = `location${I}_${T}`;

export type LocationVocabulary<
	I extends number,
	T extends WgslTypeName,
> = {
	[K in LocationAlias<I, T>]: K extends `location${number}_${infer U}`
		? U extends WgslTypeName ? Type<WgslDefinitions[U]> : never
		: never;
};

/**
 * A WGSL value type decorated with `@location(index)`.
 *
 * ```ts
 * const $ = scope({ ...wgsl.import(), uv: location(0, "vec2f") });
 * ```
 */
export type InterpolationType = "perspective" | "linear" | "flat";
export type InterpolationSampling =
	| "center"
	| "centroid"
	| "sample"
	| "first"
	| "either";

export interface LocationOptions {
	/**
	 * WGSL interpolation qualifier emitted next to `@location(n)`.
	 *
	 * Integer varyings MUST be `flat` — WGSL rejects an interpolated `u32` or
	 * `i32` outright — so any pipeline passing an index, an enum tag or a flag
	 * between stages needs this.
	 */
	interpolate?: InterpolationType;
	/** Sampling qualifier; only meaningful together with `interpolate`. */
	sampling?: InterpolationSampling;
}

function interpolationAttribute(options: LocationOptions | undefined): string {
	if (!options?.interpolate) return "";
	if (options.sampling) return ` @interpolate(${options.interpolate}, ${options.sampling})`;
	return ` @interpolate(${options.interpolate})`;
}

export function location<const T extends WgslTypeName>(
	index: number,
	type: T,
	options?: LocationOptions,
): Type<WgslDefinitions[T]> {
	if (!Number.isInteger(index) || index < 0) {
		throw new Error(`Shader location must be a non-negative integer, got ${index}.`);
	}
	// scope.type() is overloaded per definition form; with a generic name the
	// overload set collapses to a union whose .configure() is not callable.
	// Only the configure step needs the narrowing.
	const parse = wgsl.type as (
		definition: string,
	) => {
		configure(meta: { description: string; category: string }): Type<WgslDefinitions[T]>;
	};
	return parse(type).configure({
		description: `@location(${index})${interpolationAttribute(options)}`,
		// The exporter reads the value type back out of the category, since the
		// description slot is taken by the attribute.
		category: `shader-type:${type}`,
	});
}

/**
 * The cross product of `types` and `indices` as `location<i>_<type>` aliases,
 * ready to spread into an application scope.
 *
 * ```ts
 * const $ = scope({
 *   ...wgsl.import(),
 *   ...locations(["vec2f", "vec4f"], [0, 1]),
 * });
 * const params = engine.type({ uv: "location0_vec2f" });
 * ```
 */
export function locations<
	const T extends readonly WgslTypeName[],
	const I extends readonly number[] = readonly [0],
>(
	types: T,
	indices: I = [0] as unknown as I,
	options?: LocationOptions,
): LocationVocabulary<I[number], T[number]> {
	const vocabulary: Record<string, unknown> = {};
	for (const type of types) {
		for (const index of indices) {
			vocabulary[`location${index}_${type}`] = location(index, type, options);
		}
	}
	return vocabulary as LocationVocabulary<I[number], T[number]>;
}
