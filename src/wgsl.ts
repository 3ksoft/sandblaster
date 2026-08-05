export interface ParsedComputeShader {
	entryPoint: string;
	workgroupSize: readonly [number, number, number];
	/** Declarations outside the selected compute entry point. */
	include: string;
	/** Body of the selected compute entry point. */
	code: string;
}

/**
 * Transitional adapter for conventional WGSL files containing a complete
 * compute entry point. Sandblaster-native definitions should pass a short body.
 */
export function parseComputeShader(
	source: string,
	requestedEntryPoint?: string,
): ParsedComputeShader {
	const fnPattern = /@compute\s+@workgroup_size\s*\(([^)]*)\)\s*fn\s+([A-Za-z_]\w*)\s*\([^{}]*\)\s*\{/g;
	let match: RegExpExecArray | null = null;
	for (const candidate of source.matchAll(fnPattern)) {
		if (!requestedEntryPoint || candidate[2] === requestedEntryPoint) {
			match = candidate as RegExpExecArray;
			break;
		}
	}
	if (!match || match.index === undefined) {
		throw new Error(
			requestedEntryPoint
				? `Compute entry point '${requestedEntryPoint}' was not found.`
				: "No compute entry point was found.",
		);
	}

	const open = match.index + match[0].length - 1;
	let depth = 1;
	let close = open + 1;
	for (; close < source.length && depth > 0; close++) {
		const char = source[close];
		if (char === "{") depth++;
		else if (char === "}") depth--;
	}
	if (depth !== 0) throw new Error(`Compute entry point '${match[2]}' has an unclosed body.`);

	const dimensions = match[1]!.split(",").map((part) => Number(part.trim()));
	if (dimensions.some((value) => !Number.isInteger(value) || value <= 0) || dimensions.length > 3) {
		throw new Error(`Invalid @workgroup_size(${match[1]}).`);
	}
	const workgroupSize: readonly [number, number, number] = [
		dimensions[0]!,
		dimensions[1] ?? 1,
		dimensions[2] ?? 1,
	];
	const include = `${source.slice(0, match.index)}${source.slice(close)}`.trim();
	return {
		entryPoint: match[2]!,
		workgroupSize,
		include,
		code: source.slice(open + 1, close - 1).trim(),
	};
}
