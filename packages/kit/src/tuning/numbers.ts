import type { Range, Value } from "../schema/tuning.js";

/** Up to 1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8 or 10 times a power of ten. */
function niceCeil(x: number) {
	const power = 10 ** Math.floor(Math.log10(x));
	return ([1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8].find(step => x / power <= step + 1e-9) ?? 10) * power;
}

/** The nearest 1, 2, 5 or 10 times a power of ten. */
function niceStep(x: number) {
	const power = 10 ** Math.floor(Math.log10(x)), mantissa = x / power;
	return (mantissa < 1.5 ? 1 : mantissa < 3.5 ? 2 : mantissa < 7.5 ? 5 : 10) * power;
}

/** The slider of a value that the game gives no range for: from 0 to about three times the value. */
export function defaultRange(initial: number): Range {
	if (initial === 0) return [0, 1, 0.01];
	const end = niceCeil(Math.abs(initial) * 3), step = niceStep(end / 400);
	return initial < 0 ? [-end, 0, step] : [0, end, step];
}

/** A range that also holds the value, which may be typed or set by the game. */
export function widen([min, max, step]: Range, value: number): Range {
	if (value > max) max = value > 0 ? niceCeil(value * 1.5) : 0;
	if (value < min) min = value < 0 ? -niceCeil(-value * 1.5) : 0;
	return [min, max, step];
}

/** The position of a slider, on its nearest step. */
export function snap([min, max, step]: Range, value: number) {
	const snapped = Number((min + Math.round((value - min) / step) * step).toPrecision(10));
	return Math.min(max, Math.max(min, snapped));
}

/** What someone typed, with a decimal point or comma, or null when it is not a number. */
export function parseNumber(text: string) {
	const number = Number(text.replace(",", "."));
	return text.trim() !== "" && Number.isFinite(number) ? number : null;
}

/** A number for a narrow field. */
export function formatNumber(value: number) { return String(Number(value.toPrecision(5))); }

/** A value as in code, with all digits. */
export function formatValue(value: Value): string {
	return Array.isArray(value) ? `[${value.join(", ")}]` : JSON.stringify(value);
}
