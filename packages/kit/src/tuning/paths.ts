import type { Value } from "../schema/tuning.js";

/** Paths of all values in the object of a game, such as `"player.speed"`. */
export type Path<T> = {
	[K in keyof T & string]: T[K] extends Value | readonly number[] ? K
		: T[K] extends readonly unknown[] ? never
		: T[K] extends object ? `${K}.${Path<T[K]>}`
		: never;
}[keyof T & string];

type At<T, P extends string> = P extends `${infer K}.${infer Rest}` ? K extends keyof T ? At<T[K], Rest> : never
	: P extends keyof T ? T[P] : never;

/** Paths of the values that have type V. */
export type PathOf<T, V> = { [P in Path<T>]: At<T, P> extends V ? P : never }[Path<T>];

export type Tree = Record<string, unknown>;

export function isValue(value: unknown): value is Value {
	return Array.isArray(value)
		? value.length > 0 && value.every(item => typeof item === "number")
		: ["number", "boolean", "string"].includes(typeof value);
}

export function listPaths(tree: Tree, prefix = ""): string[] {
	return Object.entries(tree).flatMap(([key, value]) => isValue(value) ? [prefix + key]
		: value !== null && typeof value === "object" && !Array.isArray(value) ? listPaths(value as Tree, prefix + key + ".")
		: []);
}

/** The value at the path, or undefined when the object has no such value. */
export function getValue(tree: Tree, path: string): Value | undefined {
	let value: unknown = tree;
	for (const key of path.split(".")) {
		if (value === null || typeof value !== "object" || !Object.hasOwn(value, key)) return undefined;
		value = (value as Tree)[key];
	}
	return isValue(value) ? value : undefined;
}

export function setValue(tree: Tree, path: string, value: Value) {
	const keys = path.split("."), last = keys.pop()!;
	for (const key of keys) tree = tree[key] as Tree;
	// A new array, so that a game may keep the old one until it restarts.
	tree[last] = copy(value);
}

export function copy(value: Value): Value { return Array.isArray(value) ? [...value] : value; }

export function same(a: Value | undefined, b: Value | undefined) {
	return Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((item, k) => item === b[k]) : a === b;
}
