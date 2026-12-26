// Które zasoby naprawdę czyta dany entry point. Program renderujący ma jeden zestaw bindingów na dwa
// etapy, a WebGPU liczy limity osobno dla każdego etapu po `visibility`, nie po użyciu. Tryb
// compatibility daje domyślnie 0 buforów storage w vertex i 4 we fragment, więc widoczność
// „na zapas” potrafi zablokować program, który by się zmieścił.
//
// To przegląd tekstu, nie kompilator: może uznać zasób za używany, gdy jego nazwą jest np. pole
// structa albo zmienna lokalna. Odwrotnie się nie pomyli, bo WGSL pozwala sięgnąć do zasobu tylko
// po nazwie i tylko z ciała funkcji.

const IDENTIFIER = /[\p{XID_Start}_]\p{XID_Continue}*/gu;

/** Komentarze zamienione na spację; blokowe w WGSL mogą się zagnieżdżać. */
function stripComments(source: string): string {
	let out = "";
	let from = 0;
	let i = 0;
	while (i < source.length) {
		if (source.startsWith("//", i)) {
			out += `${source.slice(from, i)} `;
			while (i < source.length && source[i] !== "\n") i++;
			from = i;
		} else if (source.startsWith("/*", i)) {
			out += `${source.slice(from, i)} `;
			let depth = 0;
			do {
				if (source.startsWith("/*", i)) { depth++; i += 2; }
				else if (source.startsWith("*/", i)) { depth--; i += 2; }
				else i++;
			} while (depth > 0 && i < source.length);
			from = i;
		} else {
			i++;
		}
	}
	return out + source.slice(from);
}

/** Identyfikatory z ciała każdej funkcji modułu. */
function functionBodies(source: string): Map<string, Set<string>> {
	const bodies = new Map<string, Set<string>>();
	for (const match of source.matchAll(/\bfn\s+([\p{XID_Start}_]\p{XID_Continue}*)/gu)) {
		const start = source.indexOf("{", match.index);
		if (start < 0) continue;
		let depth = 0;
		let end = start;
		for (; end < source.length; end++) {
			if (source[end] === "{") depth++;
			else if (source[end] === "}" && --depth === 0) break;
		}
		bodies.set(match[1]!, new Set(source.slice(start, end).match(IDENTIFIER)));
	}
	return bodies;
}

/**
 * Zwraca funkcję, która dla entry pointu podaje identyfikatory z jego ciała i z ciał wszystkich
 * funkcji, do których dochodzi. Nazwa zasobu w tym zbiorze = etap go używa.
 */
export function identifiersReachable(source: string): (entryPoint: string) => ReadonlySet<string> {
	const bodies = functionBodies(stripComments(source));
	return (entryPoint) => {
		const names = new Set<string>([entryPoint]);
		// Iteracja po Set obejmuje też elementy dodane w jej trakcie.
		for (const name of names) {
			for (const inner of bodies.get(name) ?? []) names.add(inner);
		}
		return names;
	};
}
