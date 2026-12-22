import type { Overrides, Value } from "../schema/tuning.js";
import { getValue, same, setValue, type Tree } from "./paths.js";

export type TuningStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Storage of the browser, or null where it is blocked or missing. */
export function browserStorage(): TuningStorage | null {
	try {
		return globalThis.localStorage ?? null;
	} catch {
		return null;
	}
}

export function read<T extends object>(storage: TuningStorage | null, key: string): T | null {
	try {
		const data: unknown = JSON.parse(storage?.getItem(key) ?? "null");
		return data !== null && typeof data === "object" ? data as T : null;
	} catch {
		return null;
	}
}

/** Without storage, or when it is full, changes last until the page is reloaded. */
export function write(storage: TuningStorage | null, key: string, data: object) {
	try {
		if (Object.keys(data).length) storage?.setItem(key, JSON.stringify(data));
		else storage?.removeItem(key);
	} catch {}
}

export const overridesKey = (name: string) => name + ".tuning";

function sameType(a: Value, b: unknown): b is Value {
	return Array.isArray(a) ? Array.isArray(b) && a.length === b.length && b.every(item => typeof item === "number")
		: typeof a === typeof b;
}

/**
 * Puts the values changed in the panel back into the object of the game, and returns a copy of the
 * values from the code. Call it right after the object, before other code reads it.
 */
export function restoreTuning<T extends object>(name: string, values: T, storage = browserStorage()): T {
	const initial = structuredClone(values);
	const saved = read<Overrides>(storage, overridesKey(name)) ?? {};
	const kept = Object.entries(saved).filter(([path, override]) => {
		const base = getValue(initial as Tree, path);
		if (base === undefined || !same(base, override?.base) || !sameType(base, override.value)) return false;
		setValue(values as Tree, path, override.value);
		return true;
	});
	if (kept.length < Object.keys(saved).length) write(storage, overridesKey(name), Object.fromEntries(kept));
	return initial;
}
