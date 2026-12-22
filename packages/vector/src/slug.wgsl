// Slug by Eric Lengyel, copyright 2017, MIT (see SLUG-LICENSE.txt).
// WGSL adaptation of SlugPixelShader.hlsl, flat 2D transform.
struct Curve { ab: vec4f, c: vec2f }
struct Instance { bounds: vec4f, offset: vec2f, base: u32, color: u32 }
struct View { size: vec2f, scale: f32, count: u32, rotation: vec2f, scaleY: f32, optical: f32 }
@group(0) @binding(0) var<storage, read> curves: array<Curve>;
@group(0) @binding(1) var<storage, read> bands: array<u32>;
@group(0) @binding(2) var<storage, read> glyphs: array<Instance>;
@group(0) @binding(3) var<uniform> view: View;
@group(0) @binding(4) var<storage, read> paints: array<f32>;

struct Sample {
	@builtin(position) position: vec4f,
	@location(0) em: vec2f,
	@location(1) @interpolate(flat) bounds: vec4f,
	@location(2) @interpolate(flat) base: u32,
	@location(3) @interpolate(flat) color: u32,
}

@vertex fn vertex(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Sample {
	let corners = array(vec2f(0,0),vec2f(1,0),vec2f(0,1),vec2f(0,1),vec2f(1,0),vec2f(1,1));
	let uv = corners[v];
	let g = glyphs[i];
	// Expand by one device pixel on each side for the antialiasing fringe.
	let scale = vec2f(view.scale, view.scaleY);
	let em = mix(g.bounds.xy, g.bounds.zw, uv) + (2.0 * uv - 1.0) / scale;
	let p = (em + g.offset) * scale;
	let r = view.rotation;
	let rotated = vec2f(dot(p,r), dot(p,vec2f(-r.y,r.x)));
	return Sample(vec4f(2.0 * rotated / view.size, 0, 1), em, g.bounds, g.base, g.color);
}

// Swap axes for the vertical ray. Return signed coverage and edge weight.
fn trace(header: u32, em: vec2f, px: f32, vertical: bool) -> vec2f {
	let start = bands[header];
	let count = bands[header + 1u];
	var cov = 0.0;
	var weight = 0.0;
	for (var i = 0u; i < count; i++) {
		let curve = curves[bands[start + i]];
		let ab = curve.ab - em.xyxy;
		let end = curve.c - em;
		let p = select(ab.xy, ab.yx, vertical);
		let q = select(ab.zw, ab.wz, vertical);
		let s = select(end, end.yx, vertical);
		if max(max(p.x,q.x),s.x) * px < -0.5 { break; }

		let signs = bitcast<vec3u>(vec3f(p.y,q.y,s.y)) >> vec3u(31);
		let shift = signs.x | (signs.y << 1u) | (signs.z << 2u);
		let code = (0x2e74u >> shift) & 0x101u;
		if code == 0u { continue; }

		let a = p - 2.0 * q + s;
		let b = p - q;
		var t: vec2f;
		if abs(a.y) < 1.0 / 65536.0 {
			t = vec2f(0.5 * p.y / b.y);
		} else {
			let d = sqrt(max(b.y * b.y - a.y * p.y, 0.0));
			t = (b.y + vec2f(-d,d)) / a.y;
		}
		let hit = ((a.x * t - 2.0 * b.x) * t + p.x) * px;
		if (code & 1u) != 0u {
			cov += saturate(hit.x + 0.5);
			weight = max(weight, saturate(1.0 - 2.0 * abs(hit.x)));
		}
		if code > 1u {
			cov -= saturate(hit.y + 0.5);
			weight = max(weight, saturate(1.0 - 2.0 * abs(hit.y)));
		}
	}
	return vec2f(cov, weight);
}

fn stopColor(i: u32) -> vec4f {
	return vec4f(paints[i+1], paints[i+2], paints[i+3], paints[i+4]);
}

fn gradient(i: u32, p: vec2f) -> vec4f {
	let u = dot(vec3f(p,1), vec3f(paints[i], paints[i+1], paints[i+2]));
	let v = dot(vec3f(p,1), vec3f(paints[i+3], paints[i+4], paints[i+5]));
	let radius = paints[i+6];
	var t = u;
	if radius > 0 { t = length(vec2f(u,v)) / radius; }
	let end = i + 8 + 5 * u32(paints[i+7]);
	var j = i + 8;
	while j+5 < end {
		if t <= paints[j+5] {
			let fraction = saturate((t - paints[j]) / max(0.000001, paints[j+5] - paints[j]));
			return mix(stopColor(j), stopColor(j+5), fraction);
		}
		j += 5;
	}
	return stopColor(j);
}

@fragment fn fragment(f: Sample) -> @location(0) vec4f {
	let px = 1.0 / fwidth(f.em);
	let uv = saturate((f.em - f.bounds.xy) / (f.bounds.zw - f.bounds.xy));
	let index = min(vec2u(uv * f32(view.count)), vec2u(view.count - 1u));
	let base = f.base & 0x3fffffffu;
	let h = trace(base + 2u * index.y, f.em, px.x, false);
	let v = trace(base + 2u * (view.count + index.x), f.em, px.y, true);
	let weighted = abs(h.x*h.y - v.x*v.y) / max(h.y + v.y, 1.0 / 65536.0);
	let coverage = max(weighted, min(abs(h.x), abs(v.x)));
	let parity = 1.0 - abs(1.0 - fract(coverage * 0.5) * 2.0);
	var color = unpack4x8unorm(f.color).wzyx;
	if (f.base & 0x40000000u) != 0u { color = gradient(f.color, f.em); }
	var ink = select(saturate(coverage), parity, (f.base & 0x80000000u) != 0u);
	if view.optical > 0.0 { ink = sqrt(ink); }
	let alpha = color.a * ink;
	return vec4f(color.rgb, 1.0) * alpha;
}
