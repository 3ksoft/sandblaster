/**
 * Artifact inspector — renders a linked artifact as a standalone HTML page.
 *
 * A linked artifact is the whole truth about a compiled engine: generated WGSL,
 * binding manifests, pipeline state and the physical layout plan of every
 * buffer. It is also a wall of JSON. This turns it into something readable
 * while debugging: what each program binds where, which bytes a record actually
 * occupies, and where padding or bit-packing moved a field.
 *
 * Deliberately dependency-free and kept out of the package root, so importing
 * the engine never drags a reporter into the bundle. The field-rendering rules
 * mirror schema-pop's markdown exporter so both describe a plan the same way.
 */

import type { Field, LayoutPlan, TypePlan } from "@schema-pop/schema";
import type {
	LinkedBindingManifest,
	LinkedBufferArtifact,
	LinkedProgramArtifact,
	SandblasterArtifact,
} from "./types";

export interface ArtifactReportOptions {
	/** Page title and top heading. */
	title?: string;
	/**
	 * Timestamp shown in the header. Pass a fixed value for reproducible
	 * output; omit for none.
	 */
	generatedAt?: string;
}

/* ------------------------------------------------------------------ utils */

const ESCAPES: Record<string, string> = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
	"'": "&#39;",
};

function escapeHtml(value: unknown): string {
	return String(value).replace(/[&<>"']/g, (char) => ESCAPES[char]!);
}

function anchor(kind: string, name: string): string {
	return `${kind}-${String(name).toLowerCase().replace(/[^a-z0-9_-]+/g, "-")}`;
}

function bytes(value: number): string {
	if (value < 1024) return `${value} B`;
	if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KiB`;
	return `${(value / (1024 * 1024)).toFixed(1)} MiB`;
}

/** Same rounding compile() uses, so the reported stride is the allocated one. */
function strideOf(type: TypePlan | undefined): number {
	const raw = Math.max(4, (type?.paddedSize ?? type?.size ?? 4) as number);
	return Math.ceil(raw / 4) * 4;
}

const SHADER_STAGES: readonly [number, string][] = [
	[1, "VERTEX"],
	[2, "FRAGMENT"],
	[4, "COMPUTE"],
];

function visibilityText(mask: number): string {
	const names = SHADER_STAGES
		.filter(([bit]) => (mask & bit) !== 0)
		.map(([, name]) => name);
	return names.length > 0 ? names.join(" | ") : String(mask);
}

/* ------------------------------------------------------- plan description */

/**
 * Human-readable name for one field's type. Same cases, in the same order, as
 * schema-pop's markdown exporter; references link to their type section.
 */
function fieldTypeHtml(field: Field | undefined, linkTypes: ReadonlySet<string>): string {
	if (!field) return `<span class="muted">unknown</span>`;
	const raw = field as any;
	switch (raw.kind) {
		case "primitive":
			return `<code>${escapeHtml(raw.name)}</code>`;
		case "reference": {
			const name = escapeHtml(raw.name);
			const indirection = raw.indirection && raw.indirection !== "inline"
				? `<span class="muted"> ${escapeHtml(raw.indirection)}</span>`
				: "";
			return linkTypes.has(raw.name)
				? `<a href="#${anchor("type", raw.name)}"><code>${name}</code></a>${indirection}`
				: `<code>${name}</code>${indirection}`;
		}
		case "string":
			return `<code>string</code>`;
		case "array": {
			const item = fieldTypeHtml(raw.item, linkTypes);
			const length = raw.exactLength ?? raw.maxLength;
			return `${item}<code>[${length ?? ""}]</code>`;
		}
		case "optional":
			return `${fieldTypeHtml(raw.inner, linkTypes)}<code>?</code>`;
		case "inlineStruct":
			return `<code>{ … }</code>`;
		case "map":
			return `<code>Map&lt;${escapeHtml(raw.keyKind)}, …&gt;</code>`;
		case "any":
			return `<code>any</code>${raw.originalType ? ` <span class="muted">(${escapeHtml(raw.originalType)})</span>` : ""}`;
		case "unit":
			return `<code>void</code>`;
		default:
			return `<code>${escapeHtml(raw.kind ?? "unknown")}</code>`;
	}
}

/** A field is bit-packed only when it occupies fewer bits than its storage. */
function isPacked(field: any): boolean {
	return (field.bitSize ?? 0) > 0
		&& (field.size ?? 0) > 0
		&& field.bitSize < field.size * 8;
}

function structFieldsHtml(type: any, linkTypes: ReadonlySet<string>): string {
	const rows = (type.fields ?? []).map((field: any) => {
		const notes: string[] = [];
		if (isPacked(field)) {
			notes.push(
				`<span class="tag warn">packed ${field.bitSize} bit @ ${field.bitOffset}</span>`,
			);
		}
		if (field.paddingAfter > 0) {
			notes.push(`<span class="tag">+${field.paddingAfter} B pad</span>`);
		}
		if (field.renamedFrom) {
			notes.push(`<span class="tag">was ${escapeHtml(field.renamedFrom)}</span>`);
		}
		if (field.type?.description) {
			notes.push(`<span class="muted">${escapeHtml(field.type.description)}</span>`);
		}
		return `<tr>
			<td class="num">${field.offset}</td>
			<td><code class="ident">${escapeHtml(field.name)}</code></td>
			<td>${fieldTypeHtml(field.type, linkTypes)}</td>
			<td class="num">${field.size}</td>
			<td>${notes.join(" ")}</td>
		</tr>`;
	}).join("");

	return `<table class="grid">
		<thead><tr><th class="num">Offset</th><th>Field</th><th>Type</th><th class="num">Size</th><th>Notes</th></tr></thead>
		<tbody>${rows}</tbody>
	</table>`;
}

/**
 * Byte map of a struct, so padding holes are visible rather than inferred.
 * Skipped when fields share storage words, since overlapping segments would
 * misrepresent a bit-packed layout.
 */
function byteMapHtml(type: any): string {
	const fields = (type.fields ?? []) as any[];
	if (fields.length === 0) return "";
	const total = type.paddedSize ?? type.size ?? 0;
	if (!total) return "";

	const sorted = [...fields].sort((a, b) => a.offset - b.offset);
	let cursor = 0;
	const segments: { label: string; size: number; kind: string }[] = [];
	for (const field of sorted) {
		if (field.offset < cursor) {
			return `<p class="muted note">Fields share storage words; see the packed
				bit offsets above rather than a byte map.</p>`;
		}
		if (field.offset > cursor) {
			segments.push({ label: "padding", size: field.offset - cursor, kind: "pad" });
		}
		segments.push({
			label: field.name,
			size: field.size,
			kind: isPacked(field) ? "packed" : "field",
		});
		cursor = field.offset + field.size;
	}
	if (cursor < total) {
		segments.push({ label: "tail padding", size: total - cursor, kind: "pad" });
	}

	const cells = segments.map((segment) => {
		const width = (segment.size / total) * 100;
		return `<span class="seg ${segment.kind}" style="width:${width.toFixed(3)}%"
			title="${escapeHtml(segment.label)} · ${segment.size} B">
			<span class="seg-label">${escapeHtml(segment.label)}</span>
		</span>`;
	}).join("");
	return `<div class="bytemap" aria-label="byte layout">${cells}</div>`;
}

function typePlanHtml(type: TypePlan, linkTypes: ReadonlySet<string>): string {
	const raw = type as any;
	const badges = [
		`<span class="tag">${escapeHtml(raw.kind)}</span>`,
		raw.obsolete ? `<span class="tag warn">obsolete</span>` : "",
	].join("");

	const meta = `<p class="muted">size <b>${raw.size}</b> · align <b>${raw.align}</b> · padded <b>${raw.paddedSize}</b></p>`;

	let body = "";
	if (raw.kind === "struct") {
		body = byteMapHtml(raw) + structFieldsHtml(raw, linkTypes);
	} else if (raw.kind === "enum") {
		const rows = (raw.variants ?? []).map((variant: any) =>
			`<tr><td><code class="ident">${escapeHtml(variant.name)}</code></td>
			<td class="num">${variant.value}</td>
			<td>${variant.description ? escapeHtml(variant.description) : ""}</td></tr>`
		).join("");
		body = `<p class="muted">underlying <code>${escapeHtml(raw.underlyingType)}</code></p>
			<table class="grid"><thead><tr><th>Variant</th><th class="num">Value</th><th></th></tr></thead>
			<tbody>${rows}</tbody></table>`;
	} else if (raw.kind === "union") {
		const rows = (raw.variants ?? []).map((variant: any) =>
			`<tr><td><code class="ident">${escapeHtml(variant.name)}</code></td>
			<td>${fieldTypeHtml(variant.type, linkTypes)}</td>
			<td class="num">${variant.tag ?? ""}</td></tr>`
		).join("");
		body = `<p class="muted">tag <code>${escapeHtml(raw.tagType)}</code> ·
			${raw.tagSize} B at offset ${raw.tagOffset}${
			raw.discriminant ? ` · discriminant <code>${escapeHtml(raw.discriminant)}</code>` : ""
		}</p>
			<table class="grid"><thead><tr><th>Variant</th><th>Type</th><th class="num">Tag</th></tr></thead>
			<tbody>${rows}</tbody></table>`;
	} else {
		body = `<p>Alias for ${fieldTypeHtml(raw.type, linkTypes)}.</p>`;
	}

	return `<section class="type" id="${anchor("type", raw.name)}">
		<h4><code class="ident">${escapeHtml(raw.name)}</code> ${badges}</h4>
		${raw.description ? `<p>${escapeHtml(raw.description)}</p>` : ""}
		${meta}
		${body}
	</section>`;
}

/* --------------------------------------------------------------- WGSL */

const WGSL_TOKENS =
	/(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(@[A-Za-z_]\w*)|\b(fn|let|var|const|struct|return|if|else|for|while|loop|break|continue|continuing|discard|switch|case|default|override|alias|true|false)\b|\b(u32|i32|f32|f16|bool|atomic|array|ptr|vec[234][fiuh]?|mat[234]x[234][fh]?|storage|uniform|workgroup|private|function|read|write|read_write)\b|\b(0[xX][0-9a-fA-F]+|\d+\.?\d*(?:[uif]|h)?)\b/g;

const TOKEN_CLASS = ["c", "a", "k", "t", "n"];

function highlightWgslLine(line: string): string {
	let out = "";
	let last = 0;
	for (const match of line.matchAll(WGSL_TOKENS)) {
		const index = match.index ?? 0;
		out += escapeHtml(line.slice(last, index));
		const group = match.slice(1).findIndex((value) => value !== undefined);
		out += `<span class="${TOKEN_CLASS[group] ?? "n"}">${escapeHtml(match[0])}</span>`;
		last = index + match[0].length;
	}
	return out + escapeHtml(line.slice(last));
}

function sourceHtml(source: string): string {
	const lines = source.replace(/\n$/, "").split("\n");
	const width = String(lines.length).length;
	const rendered = lines.map((line, index) =>
		`<span class="ln">${String(index + 1).padStart(width, " ")}</span>${highlightWgslLine(line)}`
	).join("\n");
	return `<pre class="wgsl"><code>${rendered}</code></pre>`;
}

/* ----------------------------------------------------------- structures */

function bindingsTableHtml(
	bindings: readonly LinkedBindingManifest[],
	buffersById: ReadonlyMap<number, LinkedBufferArtifact>,
): string {
	if (bindings.length === 0) {
		return `<p class="muted note">No shader resources.</p>`;
	}
	const rows = [...bindings]
		.sort((a, b) => a.group - b.group || a.binding - b.binding)
		.map((binding) => {
			const kind = binding.kind ?? "buffer";
			const buffer = buffersById.get(binding.resourceId);
			const target = kind !== "buffer"
				? `<span class="tag">${kind} #${binding.resourceId}</span>`
				: buffer
				? `<a href="#${anchor("buffer", String(binding.resourceId))}">${escapeHtml(buffer.label ?? binding.resourceType)}</a>`
				: `<span class="tag warn">missing #${binding.resourceId}</span>`;
			const flags = [
				binding.representation === "packed"
					? `<span class="tag warn">packed</span>`
					: "",
				binding.buffer?.hasDynamicOffset
					? `<span class="tag">dynamic offset</span>`
					: "",
				binding.resourceBinding
					? `<span class="tag">range ${binding.resourceBinding.offset ?? 0}${
						binding.resourceBinding.size !== undefined
							? ` +${binding.resourceBinding.size}`
							: ""
					}</span>`
					: "",
				binding.buffer?.minBindingSize
					? `<span class="tag">min ${binding.buffer.minBindingSize} B</span>`
					: "",
			].join(" ");
			return `<tr>
				<td class="num">${binding.group}</td>
				<td class="num">${binding.binding}</td>
				<td><code class="ident">${escapeHtml(binding.name)}</code></td>
				<td>${target}</td>
				<td><code>${escapeHtml(binding.buffer?.type ?? (binding.storageTexture ? "storage-texture" : kind))}</code></td>
				<td><code>${escapeHtml(binding.wgslType ?? kind)}</code></td>
				<td>${escapeHtml(visibilityText(binding.visibility))}</td>
				<td>${flags}</td>
			</tr>`;
		}).join("");

	return `<table class="grid">
		<thead><tr>
			<th class="num">Group</th><th class="num">Binding</th><th>Name</th>
			<th>Resource</th><th>Access</th><th>WGSL type</th><th>Visibility</th><th></th>
		</tr></thead>
		<tbody>${rows}</tbody>
	</table>`;
}

function keyValueHtml(entries: readonly (readonly [string, string])[]): string {
	const rows = entries
		.filter(([, value]) => value !== "")
		.map(([key, value]) => `<div><dt>${escapeHtml(key)}</dt><dd>${value}</dd></div>`)
		.join("");
	return `<dl class="kv">${rows}</dl>`;
}

function programHtml(
	program: LinkedProgramArtifact,
	buffersById: ReadonlyMap<number, LinkedBufferArtifact>,
): string {
	const manifest = program.manifest as any;
	const pipeline = program.pipeline as any;
	const id = anchor("program", `${program.kind}-${manifest.id}`);

	const entries: (readonly [string, string])[] = [
		["kind", `<code>${escapeHtml(program.kind)}</code>`],
		["id", String(manifest.id)],
		["groups", manifest.groups.length > 0
			? manifest.groups.map((group: number) => `<code>${group}</code>`).join(", ")
			: `<span class="muted">none</span>`],
		["type roots", (manifest.typeRoots ?? []).length > 0
			? manifest.typeRoots
				.map((name: string) => `<a href="#${anchor("type", name)}"><code>${escapeHtml(name)}</code></a>`)
				.join(", ")
			: `<span class="muted">none</span>`],
	];

	if (program.kind === "compute") {
		entries.push(["entry point", `<code>${escapeHtml(manifest.entryPoint)}</code>`]);
		entries.push([
			"workgroup size",
			`<code>${manifest.workgroupSize.join(" × ")}</code>
			<span class="muted">= ${manifest.workgroupSize.reduce((a: number, b: number) => a * b, 1)} invocations</span>`,
		]);
	} else {
		entries.push(["vertex entry", `<code>${escapeHtml(manifest.vertex.entryPoint)}</code>`]);
		if (manifest.vertex.outputStruct) {
			entries.push(["vertex output", `<code>${escapeHtml(manifest.vertex.outputStruct)}</code>`]);
		}
		if (manifest.fragment) {
			entries.push(["fragment entry", `<code>${escapeHtml(manifest.fragment.entryPoint)}</code>`]);
			if (manifest.fragment.outputStruct) {
				entries.push(["fragment output", `<code>${escapeHtml(manifest.fragment.outputStruct)}</code>`]);
			}
		}
		if (pipeline.primitive) {
			entries.push(["primitive", `<code>${escapeHtml(JSON.stringify(pipeline.primitive))}</code>`]);
		}
		if (pipeline.fragment?.targets) {
			entries.push([
				"targets",
				pipeline.fragment.targets
					.map((target: any) => `<code>${escapeHtml(target?.format ?? "null")}</code>`)
					.join(", "),
			]);
		}
		if (pipeline.depthStencil) {
			entries.push(["depth / stencil", `<code>${escapeHtml(JSON.stringify(pipeline.depthStencil))}</code>`]);
		}
		if (pipeline.multisample) {
			entries.push(["multisample", `<code>${escapeHtml(JSON.stringify(pipeline.multisample))}</code>`]);
		}
	}

	const constants = program.kind === "compute"
		? pipeline.constants
		: { ...pipeline.vertex?.constants, ...pipeline.fragment?.constants };
	if (constants && Object.keys(constants).length > 0) {
		entries.push([
			"pipeline constants",
			Object.entries(constants)
				.map(([key, value]) => `<code>${escapeHtml(key)} = ${escapeHtml(String(value))}</code>`)
				.join(", "),
		]);
	}

	const gaps = manifest.groups.length > 0 && Math.max(...manifest.groups) + 1 !== manifest.groups.length
		? `<p class="banner">Bind groups are not contiguous from 0. The engine
			creates an empty layout for each gap, which is legal but costs a
			layout object per missing group.</p>`
		: "";

	return `<section class="card" id="${id}">
		<h3><span class="tag ${program.kind}">${escapeHtml(program.kind)}</span>
			<code class="ident">${escapeHtml(program.label)}</code></h3>
		${keyValueHtml(entries)}
		${gaps}
		<h4>Bindings</h4>
		${bindingsTableHtml(manifest.bindings, buffersById)}
		<details class="source">
			<summary>Generated WGSL <span class="muted">${program.source.split("\n").length} lines</span></summary>
			${sourceHtml(program.source)}
		</details>
	</section>`;
}

function bufferHtml(
	buffer: LinkedBufferArtifact,
	usedBy: readonly { program: LinkedProgramArtifact; binding: LinkedBindingManifest }[],
): string {
	const plan = buffer.plan as LayoutPlan;
	const types = (plan.types ?? []) as TypePlan[];
	const linkTypes = new Set(types.map((type) => type.name));
	const root = types.find((type) => type.name === buffer.typeName);
	const stride = strideOf(root);
	const total = stride * buffer.count;

	const uniformUses = usedBy.filter((use) => use.binding.buffer?.type === "uniform");
	const std140Risk = uniformUses.length > 0 && root !== undefined
		&& ((root as any).paddedSize ?? 0) % 16 !== 0;

	const entries: (readonly [string, string])[] = [
		["resource id", `<code>${buffer.resourceId}</code>`],
		["schema type", root
			? `<a href="#${anchor("type", buffer.typeName)}"><code>${escapeHtml(buffer.typeName)}</code></a>`
			: `<code>${escapeHtml(buffer.typeName)}</code> <span class="tag warn">not in plan</span>`],
		["representation", `<code>${escapeHtml(buffer.representation)}</code>`],
		["records", `<code>${buffer.count}</code>`],
		["stride", `<code>${stride} B</code>${
			root && stride !== ((root as any).paddedSize ?? 0)
				? ` <span class="muted">padded from ${(root as any).paddedSize}</span>`
				: ""
		}`],
		["total size", `<code>${bytes(total)}</code> <span class="muted">${total} B</span>`],
		["layout", `<code>${escapeHtml(plan.layout ?? "?")}</code> ·
			<code>${escapeHtml(plan.endian ?? "?")}</code> ·
			word <code>${escapeHtml(String(plan.wordSize ?? "?"))}</code>${
			(plan as any).autoPack ? ` · <span class="tag warn">autoPack</span>` : ""
		}`],
		["used by", usedBy.length > 0
			? usedBy.map((use) =>
				`<a href="#${anchor("program", `${use.program.kind}-${(use.program.manifest as any).id}`)}">
					<code>${escapeHtml(use.program.label)}</code></a>
				<span class="muted">as ${escapeHtml(use.binding.name)} @${use.binding.group}.${use.binding.binding}</span>`
			).join("<br>")
			: `<span class="tag warn">unused</span>`],
	];

	const warning = std140Risk
		? `<p class="banner warn">Bound as a uniform, but the record is
			${(root as any).paddedSize} B — not a multiple of 16. Sandblaster analyzes
			every buffer with a std430 layout, so a std140 violation surfaces as a
			driver validation error at pipeline creation, not here.</p>`
		: "";

	return `<section class="card" id="${anchor("buffer", String(buffer.resourceId))}">
		<h3><span class="tag buffer">buffer</span>
			<code class="ident">${escapeHtml(buffer.label ?? `#${buffer.resourceId}`)}</code></h3>
		${keyValueHtml(entries)}
		${warning}
		<h4>Layout plan <span class="muted">${types.length} type${types.length === 1 ? "" : "s"}</span></h4>
		<div class="types">${types.map((type) => typePlanHtml(type, linkTypes)).join("")}</div>
	</section>`;
}

function matrixHtml(
	artifact: SandblasterArtifact,
	buffersById: ReadonlyMap<number, LinkedBufferArtifact>,
): string {
	if (artifact.buffers.length === 0 || artifact.programs.length === 0) return "";
	const header = artifact.programs
		.map((program) =>
			`<th><a href="#${anchor("program", `${program.kind}-${(program.manifest as any).id}`)}">${escapeHtml(program.label)}</a></th>`
		).join("");

	const rows = artifact.buffers.map((buffer) => {
		const cells = artifact.programs.map((program) => {
			const binding = (program.manifest as any).bindings
				.find((entry: LinkedBindingManifest) => entry.resourceId === buffer.resourceId);
			if (!binding) return `<td class="empty"></td>`;
			const access = binding.buffer.type === "uniform"
				? "uniform"
				: binding.buffer.type === "read-only-storage"
					? "read"
					: "read_write";
			return `<td class="hit ${access.replace("-", "")}">
				<code>${binding.group}.${binding.binding}</code>
				<span class="muted">${escapeHtml(access)}</span>
			</td>`;
		}).join("");
		return `<tr><th class="row"><a href="#${anchor("buffer", String(buffer.resourceId))}">${
			escapeHtml(buffer.label ?? `#${buffer.resourceId}`)
		}</a></th>${cells}</tr>`;
	}).join("");

	return `<table class="grid matrix">
		<thead><tr><th></th>${header}</tr></thead>
		<tbody>${rows}</tbody>
	</table>`;
}

/* ------------------------------------------------------------------ page */

const STYLE = `
:root{--bg:#fbfbfd;--fg:#16161a;--muted:#6b6b7b;--line:#e2e2ea;--card:#fff;--accent:#0b63c5;--warn:#a4530a;--warnbg:#fff5e6;--code:#f4f4f8}
@media (prefers-color-scheme:dark){:root{--bg:#0d0d11;--fg:#e6e6ea;--muted:#8f8fa3;--line:#26262f;--card:#141419;--accent:#7cc4ff;--warn:#ffb765;--warnbg:#2a1f10;--code:#1b1b22}}
:root[data-theme=dark]{--bg:#0d0d11;--fg:#e6e6ea;--muted:#8f8fa3;--line:#26262f;--card:#141419;--accent:#7cc4ff;--warn:#ffb765;--warnbg:#2a1f10;--code:#1b1b22}
:root[data-theme=light]{--bg:#fbfbfd;--fg:#16161a;--muted:#6b6b7b;--line:#e2e2ea;--card:#fff;--accent:#0b63c5;--warn:#a4530a;--warnbg:#fff5e6;--code:#f4f4f8}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.55 ui-sans-serif,system-ui,sans-serif}
.shell{display:grid;grid-template-columns:216px minmax(0,1fr);gap:36px;max-width:1320px;margin:0 auto;padding:28px 24px 96px}
.content{min-width:0}
.sidebar{position:sticky;top:0;align-self:start;max-height:100vh;overflow-y:auto;padding:4px 0 24px;scrollbar-width:thin}
.brand{display:block;font-size:15px;font-weight:650;letter-spacing:-.01em;text-decoration:none;color:var(--fg);margin:0 0 16px}
.nav-group{margin:0 0 14px}
.nav-label{font:600 10px/1.6 ui-monospace,monospace;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin:0 0 4px}
.sidebar nav a{display:flex;align-items:center;gap:7px;padding:3px 8px;margin-left:-8px;border-radius:5px;font-size:13px;text-decoration:none;color:var(--fg);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sidebar nav a:hover{background:var(--code)}
.dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--accent)}
.dot.render{background:var(--warn)}
.dot.buffer{background:var(--muted)}
h1{font-size:24px;letter-spacing:-.02em;margin:0 0 4px}
h2{font-size:17px;margin:36px 0 12px;padding-bottom:6px;border-bottom:1px solid var(--line);scroll-margin-top:16px}
.card{scroll-margin-top:16px}
@media (max-width:900px){
.shell{grid-template-columns:1fr;gap:20px;padding:20px 16px 64px}
.sidebar{position:static;max-height:none;border-bottom:1px solid var(--line);padding-bottom:12px}
.sidebar nav{display:flex;flex-wrap:wrap;gap:10px 18px}
.nav-group{margin:0}
}
h3{font-size:15px;margin:0 0 12px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
h4{font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin:20px 0 8px}
a{color:var(--accent)}
code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.92em;background:var(--code);padding:1px 5px;border-radius:4px}
a code{background:none;padding:0}
.ident{background:none;padding:0;font-weight:600}
.muted{color:var(--muted);font-weight:400}
.note{margin:6px 0}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:18px 20px;margin:0 0 16px}
.tag{display:inline-block;font:600 10px/1.6 ui-monospace,monospace;text-transform:uppercase;letter-spacing:.04em;padding:1px 6px;border-radius:4px;background:var(--code);color:var(--muted);border:1px solid var(--line)}
.tag.warn{background:var(--warnbg);color:var(--warn);border-color:transparent}
.tag.compute,.tag.render,.tag.buffer{background:var(--accent);color:var(--bg);border-color:transparent}
.banner{background:var(--code);border-left:3px solid var(--line);padding:8px 12px;border-radius:0 6px 6px 0;margin:12px 0;color:var(--muted)}
.banner.warn{background:var(--warnbg);border-left-color:var(--warn);color:var(--warn)}
.kv{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:8px 20px;margin:0}
.kv div{min-width:0}
.kv dt{font:600 10px/1.6 ui-monospace,monospace;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}
.kv dd{margin:0;word-break:break-word}
table.grid{width:100%;border-collapse:collapse;margin:4px 0 8px;font-size:13px;display:block;overflow-x:auto}
table.grid th,table.grid td{text-align:left;padding:5px 10px;border-bottom:1px solid var(--line);white-space:nowrap}
table.grid thead th{font:600 10px/1.8 ui-monospace,monospace;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}
table.grid td.num,table.grid th.num{text-align:right;font-variant-numeric:tabular-nums}
table.matrix th.row{font-weight:600}
table.matrix td.empty{background:repeating-linear-gradient(45deg,transparent,transparent 4px,var(--line) 4px,var(--line) 5px)}
table.matrix td.hit{font-size:12px}
.bytemap{display:flex;width:100%;height:26px;margin:8px 0 12px;border-radius:5px;overflow:hidden;border:1px solid var(--line)}
.seg{display:flex;align-items:center;justify-content:center;overflow:hidden;font:10px/1 ui-monospace,monospace;border-right:1px solid var(--bg)}
.seg:last-child{border-right:0}
.seg.field{background:color-mix(in srgb,var(--accent) 22%,transparent)}
.seg.packed{background:color-mix(in srgb,var(--warn) 30%,transparent)}
.seg.pad{background:repeating-linear-gradient(45deg,transparent,transparent 3px,var(--line) 3px,var(--line) 6px)}
.seg-label{padding:0 4px;text-overflow:ellipsis;overflow:hidden;white-space:nowrap;color:var(--fg);opacity:.75}
details.source{margin-top:18px}
details.source>summary{font:600 13px/1.6 ui-sans-serif,system-ui,sans-serif;text-transform:uppercase;letter-spacing:.06em;font-size:11px;color:var(--muted);cursor:pointer;padding:4px 0;list-style:none;display:flex;align-items:center;gap:7px;user-select:none}
details.source>summary::-webkit-details-marker{display:none}
details.source>summary::before{content:"▶";font-size:9px;transition:transform .12s ease;color:var(--muted)}
details.source[open]>summary::before{transform:rotate(90deg)}
details.source>summary:hover{color:var(--fg)}
pre.wgsl{background:var(--code);border:1px solid var(--line);border-radius:8px;padding:12px 14px;overflow:auto;max-height:60vh;margin:6px 0 0;font-size:12.5px;line-height:1.6}
pre.wgsl code{background:none;padding:0;font-size:inherit}
.ln{display:inline-block;width:3.5ch;margin-right:14px;text-align:right;color:var(--muted);opacity:.6;user-select:none}
.wgsl .c{color:var(--muted);font-style:italic}
.wgsl .a{color:var(--warn)}
.wgsl .k{color:var(--accent);font-weight:600}
.wgsl .t{color:color-mix(in srgb,var(--accent) 70%,var(--fg))}
.wgsl .n{color:color-mix(in srgb,var(--warn) 60%,var(--fg))}
.types{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px;align-items:start}
.type{min-width:0;border:1px solid var(--line);border-radius:8px;padding:12px 14px;margin:0;background:var(--bg);scroll-margin-top:16px}
.type>h4{text-transform:none;letter-spacing:0;font-size:14px;color:var(--fg);margin:0 0 6px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.type>p{margin:4px 0}
.type table.grid{margin-bottom:0}
/* A struct wide enough to need it scrolls inside its own card. */
.type table.grid th,.type table.grid td{padding:4px 8px}
.empty-state{color:var(--muted);font-style:italic}
`;

function validate(value: unknown): SandblasterArtifact {
	if (!value || typeof value !== "object") {
		throw new Error("Invalid Sandblaster artifact: expected an object.");
	}
	const artifact = value as Partial<SandblasterArtifact>;
	if (artifact.format !== "sandblaster") {
		throw new Error("Invalid Sandblaster artifact format.");
	}
	if (!Array.isArray(artifact.buffers) || !Array.isArray(artifact.programs)) {
		throw new Error("Invalid Sandblaster artifact: buffers and programs must be arrays.");
	}
	return artifact as SandblasterArtifact;
}

/**
 * Render a linked artifact — the value `engine.serialize()` produces — as a
 * standalone HTML document. Accepts the JSON string or the parsed object.
 */
export function artifactReport(
	source: SandblasterArtifact | string | object,
	options: ArtifactReportOptions = {},
): string {
	const artifact = validate(
		typeof source === "string" ? JSON.parse(source) : source,
	);
	const title = options.title ?? "Sandblaster artifact";
	const buffersById = new Map(
		artifact.buffers.map((buffer) => [buffer.resourceId, buffer]),
	);

	const usesByResource = new Map<
		number,
		{ program: LinkedProgramArtifact; binding: LinkedBindingManifest }[]
	>();
	for (const program of artifact.programs) {
		for (const binding of (program.manifest as any).bindings as LinkedBindingManifest[]) {
			const list = usesByResource.get(binding.resourceId) ?? [];
			list.push({ program, binding });
			usesByResource.set(binding.resourceId, list);
		}
	}

	const wgslLines = artifact.programs
		.reduce((total, program) => total + program.source.split("\n").length, 0);

	const header = keyValueHtml([
		["format", `<code>${escapeHtml(artifact.format)}</code> v${escapeHtml(String(artifact.version))}`],
		["programs", `${artifact.programs.length} <span class="muted">(${
			artifact.programs.filter((program) => program.kind === "compute").length
		} compute, ${
			artifact.programs.filter((program) => program.kind === "render").length
		} render)</span>`],
		["buffers", String(artifact.buffers.length)],
		["generated WGSL", `${wgslLines} lines`],
		...(options.generatedAt
			? [["reported at", escapeHtml(options.generatedAt)] as const]
			: []),
	]);

	const navGroup = (label: string, links: readonly string[]): string =>
		links.length === 0
			? ""
			: `<div class="nav-group"><p class="nav-label">${escapeHtml(label)}</p>${links.join("")}</div>`;

	const toc = [
		navGroup("Overview", [
			artifact.buffers.length > 0 && artifact.programs.length > 0
				? `<a href="#bindings">Bindings</a>`
				: "",
		].filter(Boolean)),
		navGroup("Programs", artifact.programs.map((program) =>
			`<a href="#${anchor("program", `${program.kind}-${(program.manifest as any).id}`)}">
				<span class="dot ${program.kind}"></span>${escapeHtml(program.label)}</a>`
		)),
		navGroup("Buffers", artifact.buffers.map((buffer) =>
			`<a href="#${anchor("buffer", String(buffer.resourceId))}">
				<span class="dot buffer"></span>${escapeHtml(buffer.label ?? `#${buffer.resourceId}`)}</a>`
		)),
	].join("");

	const programs = artifact.programs.length > 0
		? artifact.programs.map((program) => programHtml(program, buffersById)).join("")
		: `<p class="empty-state">This artifact defines no programs.</p>`;

	const buffers = artifact.buffers.length > 0
		? artifact.buffers
			.map((buffer) => bufferHtml(buffer, usesByResource.get(buffer.resourceId) ?? []))
			.join("")
		: `<p class="empty-state">This artifact defines no buffers.</p>`;

	const matrix = matrixHtml(artifact, buffersById);

	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<div class="shell">
<aside class="sidebar">
	<a class="brand" href="#top">${escapeHtml(title)}</a>
	<nav>${toc}</nav>
</aside>
<main class="content" id="top">
${header}

${matrix ? `<h2 id="bindings">Bindings</h2>${matrix}` : ""}

<h2>Programs</h2>
${programs}

<h2>Buffers</h2>
${buffers}
</main>
</div>
</body>
</html>
`;
}
