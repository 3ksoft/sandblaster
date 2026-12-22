// GuiRectInstance, 80 bytes. Positions and radii are logical pixels.
struct GuiRectInstance {
	rect: vec4f, radii: vec4f, clipRect: vec4f, clipRadii: vec4f,
	fill: u32, borderColor: u32, borderWidth: f32,
}
struct View { size: vec2f, pixels: vec2f }
@group(0) @binding(0) var<storage, read> shapes: array<GuiRectInstance>;
@group(0) @binding(1) var<uniform> view: View;

struct Sample {
	@builtin(position) position: vec4f,
	@location(0) @interpolate(flat) index: u32,
}
@vertex fn vertex(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Sample {
	let corners = array(vec2f(0,0),vec2f(1,0),vec2f(0,1),vec2f(0,1),vec2f(1,0),vec2f(1,1));
	let box = shapes[i].rect;
	let uv = corners[v];
	let p = (box.xy + uv * box.zw) / view.size + (2 * uv - 1) / view.pixels;
	return Sample(vec4f(p * vec2f(2,-2) + vec2f(-1,1), 0, 1), i);
}

fn distanceToBox(p: vec2f, box: vec4f, radii: vec4f) -> f32 {
	let halfSize = box.zw * 0.5;
	let d = p - box.xy - halfSize;
	let pair = select(radii.xy, radii.wz, d.y > 0);
	let r = min(select(pair.x, pair.y, d.x > 0), min(halfSize.x, halfSize.y));
	let q = abs(d) - halfSize + r;
	return length(max(q, vec2f(0))) + min(max(q.x,q.y),0.0) - r;
}
fn rgba(color: u32) -> vec4f {
	let c = unpack4x8unorm(color).wzyx;
	return vec4f(c.rgb * c.a, c.a);
}
@fragment fn fragment(s: Sample) -> @location(0) vec4f {
	let box = shapes[s.index];
	let px = view.size / view.pixels;
	let p = s.position.xy * px;
	let d = distanceToBox(p, box.rect, box.radii);
	let clip = distanceToBox(p, box.clipRect, box.clipRadii);
	let outer = saturate(0.5 - d / px.x);
	let inner = saturate(0.5 - (d + box.borderWidth) / px.x);
	return (rgba(box.fill) * inner + rgba(box.borderColor) * (outer - inner))
		* saturate(0.5 - clip / px.x);
}
