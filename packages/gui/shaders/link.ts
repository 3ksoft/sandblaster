// Links the GUI shaders from the scope in src/schema/gpu.ts, without a GPU.
// `bun shaders/link.ts` writes the WGSL to src/render/shaders.generated.ts, so
// neither the linker nor ArkType is needed at run time.
import { scope, wgsl } from "@schema-pop/schema";
import { location, locations, Sandblaster } from "../../../src";
import { guiRecords } from "../src/schema/gpu.js";

const common = /* wgsl */ `
fn distanceToBox(p: vec2f, box: vec4f, radii: vec4f) -> f32 {
	let halfSize = box.zw * 0.5;
	let d = p - box.xy - halfSize;
	let pair = select(radii.xy, radii.wz, d.y > 0);
	let r = min(select(pair.x, pair.y, d.x > 0), min(halfSize.x, halfSize.y));
	let q = abs(d) - halfSize + r;
	return length(max(q, vec2f(0))) + min(max(q.x, q.y), 0.0) - r;
}
fn rgba(color: u32) -> vec4f {
	let c = unpack4x8unorm(color).wzyx;
	return vec4f(c.rgb * c.a, c.a);
}
fn corner(v: u32) -> vec2f {
	return vec2f(f32(v == 1 || v >= 4), f32(v == 2 || v == 3 || v == 5));
}
fn toClip(p: vec2f) -> vec4f {
	return vec4f(p / view.size * vec2f(2, -2) + vec2f(-1, 1), 0, 1);
}`;

// Slug by Eric Lengyel, copyright 2017, MIT (see packages/vector/SLUG-LICENSE.txt).
// Same coverage as packages/vector/src/slug.wgsl, for nonzero fills.
const slug = /* wgsl */ `
// Swap axes for the vertical ray. Return signed coverage and edge weight.
fn trace(header: u32, g: GuiGlyph, em: vec2f, px: f32, vertical: bool) -> vec2f {
	let start = bands[header] + g.bandBase;
	let count = bands[header + 1];
	var cov = 0.0;
	var weight = 0.0;
	for (var i = 0u; i < count; i++) {
		let curve = curves[bands[start + i] + g.curveBase];
		let ab = curve.ab - em.xyxy;
		let end = curve.c - em;
		let p = select(ab.xy, ab.yx, vertical);
		let q = select(ab.zw, ab.wz, vertical);
		let s = select(end, end.yx, vertical);
		if max(max(p.x, q.x), s.x) * px < -0.5 { break; }

		let signs = bitcast<vec3u>(vec3f(p.y, q.y, s.y)) >> vec3u(31);
		let shift = signs.x | (signs.y << 1) | (signs.z << 2);
		let code = (0x2e74u >> shift) & 0x101u;
		if code == 0 { continue; }

		let a = p - 2.0 * q + s;
		let b = p - q;
		var t: vec2f;
		if abs(a.y) < 1.0 / 65536.0 {
			t = vec2f(0.5 * p.y / b.y);
		} else {
			let d = sqrt(max(b.y * b.y - a.y * p.y, 0.0));
			t = (b.y + vec2f(-d, d)) / a.y;
		}
		let hit = ((a.x * t - 2.0 * b.x) * t + p.x) * px;
		if (code & 1) != 0 {
			cov += saturate(hit.x + 0.5);
			weight = max(weight, saturate(1.0 - 2.0 * abs(hit.x)));
		}
		if code > 1 {
			cov -= saturate(hit.y + 0.5);
			weight = max(weight, saturate(1.0 - 2.0 * abs(hit.y)));
		}
	}
	return vec2f(cov, weight);
}`;

const blend: GPUBlendState = {
	color: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
	alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
};

export function linkShaders() {
	const engine = Sandblaster.create(scope({
		...wgsl.import(),
		...guiRecords,
		...locations(["vec2f", "vec4f"], [0, 1]),
		flatIndex: location(2, "u32", { interpolate: "flat" }),
	}));
	const buffer = (type: "GuiRectInstance" | "GuiGlyphInstance" | "GuiGlyph" | "GuiCurve", label: string) => ({
		resource: engine.buffer(engine.type(type), { label, count: 2 }),
		buffer: { type: "read-only-storage" as const },
	});
	const view = { resource: engine.buffer(engine.type("GuiView"), { label: "view" }), buffer: { type: "uniform" as const } };
	const bands = {
		resource: engine.buffer(engine.type("u32"), { label: "bands", count: 2 }),
		buffer: { type: "read-only-storage" as const },
	};
	const input = engine.type({ v: "vertex_index", i: "instance_index" });
	const color = engine.type({ color: "location0_vec4f" });

	const rect = engine.render({
		label: "gui-rect",
		resources: { shapes: buffer("GuiRectInstance", "shapes"), view },
		includes: [common],
		vertex: {
			params: input,
			returns: engine.type({ position: "builtin_position", point: "location0_vec2f", index: "flatIndex" }),
			code: /* wgsl */ `
// One device pixel on each side leaves room for the antialiased edge.
let uv = corner(v);
let box = shapes[i].rect;
let p = box.xy + uv * box.zw + (2 * uv - 1) * view.size / view.pixels;
out.position = toClip(p);
out.point = p;
out.index = i;`,
		},
		fragment: {
			params: engine.type({ point: "location0_vec2f", index: "flatIndex" }),
			returns: color,
			code: /* wgsl */ `
let box = shapes[index];
let px = view.size.x / view.pixels.x;
let d = distanceToBox(point, box.rect, box.radii);
let clip = distanceToBox(point, box.clipRect, box.clipRadii);
let outer = saturate(0.5 - d / px);
let inner = saturate(0.5 - (d + box.borderWidth) / px);
out.color = (rgba(box.fill) * inner + rgba(box.borderColor) * (outer - inner)) * saturate(0.5 - clip / px);`,
			targets: [{ blend }],
		},
	});

	const text = engine.render({
		label: "gui-text",
		resources: {
			curves: buffer("GuiCurve", "curves"), bands, table: buffer("GuiGlyph", "table"),
			glyphs: buffer("GuiGlyphInstance", "glyphs"), view,
		},
		includes: [common, slug],
		vertex: {
			params: input,
			returns: engine.type({
				position: "builtin_position", point: "location0_vec2f", em: "location1_vec2f", index: "flatIndex",
			}),
			code: /* wgsl */ `
let uv = corner(v);
let glyph = glyphs[i];
let bounds = table[glyph.glyph].bounds;
let px = view.size / view.pixels;
out.em = mix(bounds.xy, bounds.zw, uv) + (2 * uv - 1) * px / glyph.size;
let p = glyph.origin + out.em * vec2f(glyph.size, -glyph.size);
out.position = toClip(p);
out.point = p;
out.index = i;`,
		},
		fragment: {
			params: engine.type({ point: "location0_vec2f", em: "location1_vec2f", index: "flatIndex" }),
			returns: color,
			code: /* wgsl */ `
let glyph = glyphs[index];
let g = table[glyph.glyph];
let scale = glyph.size * view.pixels / view.size;
let uv = saturate((em - g.bounds.xy) / (g.bounds.zw - g.bounds.xy));
let band = min(vec2u(uv * f32(g.bandCount)), vec2u(g.bandCount - 1));
let h = trace(g.header + 2 * band.y, g, em, scale.x, false);
let w = trace(g.header + 2 * (g.bandCount + band.x), g, em, scale.y, true);
let weighted = abs(h.x * h.y - w.x * w.y) / max(h.y + w.y, 1.0 / 65536.0);
let coverage = saturate(max(weighted, min(abs(h.x), abs(w.x))));
let clip = distanceToBox(point, glyph.clipRect, glyph.clipRadii);
out.color = rgba(glyph.color) * coverage * saturate(0.5 - clip * view.pixels.x / view.size.x);`,
			targets: [{ blend }],
		},
	});
	const linked = engine.link();
	// Offsets in 32-bit words, for writing instances on the CPU.
	function words(label: string) {
		const record = linked.buffers.find(b => b.label === label)?.plan.types[0];
		if (record?.kind !== "struct") throw Error("Expected a struct for "+label);
		return Object.fromEntries([["stride",record.paddedSize/4],
			...record.fields.map(field => [field.name,field.offset/4])]) as Record<string,number>;
	}
	return {
		rect: rect.source, text: text.source,
		layouts: { rectWords: words("shapes"), glyphWords: words("glyphs"), tableWords: words("table") },
	};
}

export function generate() {
	const { rect, text, layouts } = linkShaders();
	return "// Generated by shaders/link.ts. Run `bun run shaders` after changing it or src/schema/gpu.ts.\n" +
		Object.entries(layouts).map(([name,layout]) => `export const ${name} = ${JSON.stringify(layout)} as const;\n`).join("") +
		`export const rectShader = \`${rect}\`;\nexport const textShader = \`${text}\`;\n`;
}

if (import.meta.main)
	await Bun.write(new URL("../src/render/shaders.generated.ts", import.meta.url), generate());
