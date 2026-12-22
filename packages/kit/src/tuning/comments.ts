/**
 * Comments above the keys of the tuning object, by path, from the source of the file. It expects
 * formatted code: one key per line, indented by its depth.
 */
export function readComments(source: string): Map<string, string> {
	const comments = new Map<string, string>();
	const parents: string[] = [];
	let indent = 0, lines: string[] = [], inBlock = false;
	for (const raw of source.split("\n")) {
		const line = raw.trim();
		if (inBlock || line.startsWith("/*")) {
			inBlock = !line.endsWith("*/");
			lines.push(line.replace(/^\/\*+/, "").replace(/\*+\/$/, "").replace(/^\*/, "").trim());
			continue;
		}
		if (line.startsWith("//")) {
			lines.push(line.slice(2).trim());
			continue;
		}
		const key = /^["']?(\w+)["']?:/.exec(line)?.[1];
		if (key) {
			const width = raw.length - raw.trimStart().length;
			// The first key is one level deep.
			indent ||= width;
			const depth = Math.round(width / indent) - 1;
			parents.length = Math.max(0, Math.min(depth, parents.length));
			if (depth === parents.length) {
				const text = lines.filter(Boolean).join(" ");
				if (text) comments.set([...parents, key].join("."), text);
				if (line.endsWith("{")) parents.push(key);
			}
		}
		lines = [];
	}
	return comments;
}
