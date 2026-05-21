struct Particle {
	pos: vec2<f32>,
	prevPos: vec2<f32>,
	friction: f32,
	mass: f32,
	radius: f32,
	flags: u32,  // packed: bit0=isAlwaysSimulated, bit1=isStatic, bits2-6=material_type, bit7=selected
};

struct Obstacle {
	params: vec4<f32>,
	pos: vec2<f32>,
	object_data: u32,
	rotation: f32,
};

struct Constraint {
	extra: vec2<f32>,
	breakThreshold: f32,
	cType_color: u32,
	compliance: f32,
	idxA: i32,
	idxB: i32,
	idxC: i32,
	lambda: f32,
	restValue: f32,
};

struct MpmParticle {
	C0: vec2<f32>,
	C1: vec2<f32>,
	F0: vec2<f32>,
	F1: vec2<f32>,
	pos: vec2<f32>,
	vel: vec2<f32>,
	J: f32,
	color: u32,
	mass: f32,
	type_mat: u32,
	volume: f32,
	_pad_volume: u32,
};

struct GizmoData {
    pos: vec2<f32>,
    scale: vec2<f32>,
    color: vec4<f32>,
    rotation: f32,
    shapeType: u32,
    pad: vec2<f32>,
};

@group(0) @binding(0) var<storage, read> particles: array<Particle>;
@group(0) @binding(1) var<storage, read> obstacles: array<Obstacle>;
@group(0) @binding(2) var<uniform> viewProj: mat4x4<f32>;
@group(0) @binding(3) var<storage, read> constraints: array<Constraint>;
@group(0) @binding(4) var<storage, read> gizmos: array<GizmoData>;
@group(0) @binding(5) var<storage, read> mpm_particles: array<MpmParticle>;

@group(1) @binding(0) var tex: texture_2d<f32>;
@group(1) @binding(1) var samp: sampler;

struct OverlayParams {
    bounds: vec2<f32>,
    opacity: f32,
    _pad: f32,
};
@group(1) @binding(2) var<uniform> overlayParams: OverlayParams;

struct VertexOutput {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) @interpolate(flat) instanceIdx: u32,
    @location(2) @interpolate(flat) typeIdx: u32,
};

@vertex
fn vs(@builtin(vertex_index) vertexIdx: u32, @builtin(instance_index) instanceIdx: u32) -> VertexOutput {
    var out: VertexOutput;
    let quad = array<vec2<f32>, 6>(
        vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(-1.0, 1.0),
        vec2<f32>(-1.0, 1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0)
    );
    let uv = quad[vertexIdx];
    out.uv = uv;
    out.instanceIdx = instanceIdx;
    var worldPos: vec2<f32>;
    var scale: vec2<f32> = vec2<f32>(1.0);
    if (instanceIdx < 1024u) { 
        let obs = obstacles[instanceIdx];
        let shape = obs.object_data & 0xFFu;
        scale = select(obs.params.xy, vec2<f32>(obs.params.x), shape == 0u);
        var localPos = uv * (scale + 0.05);
        if (shape == 2u) {
            localPos = uv * (scale + 30.0);
        }
        let c = cos(obs.rotation); let s = sin(obs.rotation);
        worldPos = vec2<f32>(localPos.x * c - localPos.y * s, localPos.x * s + localPos.y * c) + obs.pos;
        out.typeIdx = 0u;
    } else if (instanceIdx >= 17408u) {
        let mpmIdx = instanceIdx - 17408u; let mpm = mpm_particles[mpmIdx];
        scale = vec2<f32>(sqrt(mpm.volume) + 0.05);
        worldPos = mpm.pos + uv * scale; out.typeIdx = 2u;
    } else {
        let pIdx = instanceIdx - 1024u; let p = particles[pIdx];
        scale = vec2<f32>(p.radius + 0.05); worldPos = p.pos + uv * scale; out.typeIdx = 1u;
    }
    out.pos = viewProj * vec4<f32>(worldPos, 0.0, 1.0);
    return out;
}

@vertex
fn vs_lines(@builtin(vertex_index) vertexIdx: u32, @builtin(instance_index) instanceIdx: u32) -> @builtin(position) vec4<f32> {
    let c = constraints[instanceIdx];
    if (c.idxA < 0) { return vec4<f32>(-100.0, -100.0, -100.0, 1.0); }
    let pA = particles[u32(c.idxA)].pos;
    let pB = select(c.extra, particles[u32(c.idxB)].pos, c.idxB >= 0);
    return viewProj * vec4<f32>(select(pA, pB, vertexIdx == 1u), 0.0, 1.0);
}

@vertex
fn vs_gizmo(@builtin(vertex_index) vertexIdx: u32, @builtin(instance_index) instanceIdx: u32) -> VertexOutput {
    var out: VertexOutput; let quad = array<vec2<f32>, 6>(vec2<f32>(-1, -1), vec2<f32>(1, -1), vec2<f32>(-1, 1), vec2<f32>(-1, 1), vec2<f32>(1, -1), vec2<f32>(1, 1));
    let uv = quad[vertexIdx]; out.uv = uv; out.instanceIdx = instanceIdx; out.typeIdx = 3u;
    let g = gizmos[instanceIdx]; let c = cos(g.rotation); let s = sin(g.rotation);
    let lp = uv * g.scale; let rp = vec2<f32>(lp.x * c - lp.y * s, lp.x * s + lp.y * c);
    out.pos = viewProj * vec4<f32>(rp + g.pos, 0.0, 1.0);
    return out;
}

@fragment
fn fs(in: VertexOutput) -> @location(0) vec4<f32> {
    if (in.typeIdx == 2u) {
        let mpm = mpm_particles[in.instanceIdx - 17408u];
        if (mpm.mass <= 0.0) { discard; }
        let col = vec3<f32>(f32((mpm.color>>16u)&255u)/255.0, f32((mpm.color>>8u)&255u)/255.0, f32(mpm.color&255u)/255.0);
        return vec4<f32>(col, smoothstep(0.02, -0.02, length(in.uv * (sqrt(mpm.volume)+0.05)) - sqrt(mpm.volume)));
    }
    var d = 1000.0; var color = vec3<f32>(0.5); var data_val: u32; var alpha = 1.0;
    if (in.typeIdx == 0u) {
        let obs = obstacles[in.instanceIdx]; let shape = obs.object_data & 0xFFu; data_val = obs.object_data;
        var localPos = in.uv * (obs.params.xy + 0.05);
        if (shape == 2u) {
            localPos = in.uv * (obs.params.xy + 30.0);
        }
        if (shape == 0u) { d = length(in.uv * (obs.params.x + 0.05)) - obs.params.x; } 
        else { let q = abs(localPos) - obs.params.xy; d = length(max(q, vec2<f32>(0.0))) + min(max(q.x, q.y), 0.0); }
        if (shape == 2u) { d = -d; }
    } else if (in.typeIdx == 1u) {
        let p = particles[in.instanceIdx - 1024u];
        // ParticleFlags: bits 2-6 = material_type (→ appearance), bit 7 = selected.
        // Mapujemy je na stare object_data layout (appearance w bitach 8-15, selected w 16-23).
        let material_type = (p.flags >> 2u) & 0x1Fu;
        let selected = (p.flags >> 7u) & 0x1u;
        data_val = (material_type << 8u) | (selected << 16u);
        d = length(in.uv * (p.radius + 0.05)) - p.radius;
    } else {
        let g = gizmos[in.instanceIdx];
        if (g.shapeType == 1u) { d = length(in.uv) - 1.0; } else { d = max(abs(in.uv.x), abs(in.uv.y)) - 1.0; }
        return vec4<f32>(g.color.rgb, g.color.a * select(0.2, 1.0, abs(d) < 0.1) * select(1.0, 0.0, d > 0.0));
    }
    let appearance = (data_val >> 8u) & 255u; let flags = (data_val >> 16u) & 255u;
    if (appearance == 0u) { discard; }
    if (appearance == 1u) { color = vec3<f32>(0.2); } else if (appearance == 2u) { color = vec3<f32>(0.0, 1.0, 0.5); } 
    else if (appearance == 7u) {
        color = vec3<f32>(0.13, 0.13, 0.16);
        let obs = obstacles[in.instanceIdx];
        let shape = obs.object_data & 0xFFu;
        if (shape == 2u) {
            let localPos = in.uv * (obs.params.xy + 30.0);
            if (d < 0.0 && d > -0.2) {
                color = vec3<f32>(0.95, 0.65, 0.1);
            } else if (d <= -0.2) {
                let pattern = sin(localPos.x * 2.0 + localPos.y * 2.0);
                if (pattern > 0.6) {
                    color = vec3<f32>(0.18, 0.18, 0.22);
                }
            }
        }
    } else if (appearance == 6u) { color = vec3<f32>(0.0); alpha = 0.4; }
    alpha *= smoothstep(0.01, -0.01, d);
    if ((flags & 1u) != 0u) { color = mix(color, vec3<f32>(1.0, 1.0, 0.0), smoothstep(0.02, 0.0, abs(d + 0.01))); }
    return vec4<f32>(color, alpha);
}

@fragment
fn fs_lines() -> @location(0) vec4<f32> { return vec4<f32>(0.7, 0.7, 0.7, 0.4); }

struct MeshVertexInput { @location(0) pIdx: u32, @location(1) uv: vec2<f32> }
struct MeshVertexOutput { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32> }
@vertex
fn vs_mesh(in: MeshVertexInput) -> MeshVertexOutput {
    return MeshVertexOutput(viewProj * vec4<f32>(particles[in.pIdx].pos, 0.0, 1.0), in.uv);
}
@fragment
fn fs_mesh(in: MeshVertexOutput) -> @location(0) vec4<f32> {
    let col = textureSample(tex, samp, in.uv); if (col.a < 0.01) { discard; } return col;
}

struct TexturedVertexOutput { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32>, @location(1) opacity: f32 }
@vertex
fn vs_textured(@builtin(vertex_index) vIdx: u32, @builtin(instance_index) iIdx: u32) -> TexturedVertexOutput {
    let quad = array<vec2<f32>, 6>(vec2(-0.5, -0.5), vec2(0.5, -0.5), vec2(-0.5, 0.5), vec2(-0.5, 0.5), vec2(0.5, -0.5), vec2(0.5, 0.5));
    let uv_m = array<vec2<f32>, 6>(vec2(0, 1), vec2(1, 1), vec2(0, 0), vec2(0, 0), vec2(1, 1), vec2(1, 0));
    let g = gizmos[iIdx]; let c = cos(g.rotation); let s = sin(g.rotation);
    let lp = quad[vIdx] * g.scale * 2.0; let rp = vec2(lp.x * c - lp.y * s, lp.x * s + lp.y * c);
    return TexturedVertexOutput(viewProj * vec4<f32>(rp + g.pos, 0.0, 1.0), uv_m[vIdx], g.color.a);
}
@fragment
fn fs_textured(in: TexturedVertexOutput) -> @location(0) vec4<f32> {
    let col = textureSample(tex, samp, in.uv); return vec4(col.rgb, col.a * in.opacity);
}

struct OverlayOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_terrain_overlay(@builtin(vertex_index) vIdx: u32) -> OverlayOut {
    let bw = overlayParams.bounds.x;
    let bh = overlayParams.bounds.y;
    let quad = array<vec2<f32>, 6>(
        vec2<f32>(-bw, -bh), vec2<f32>( bw, -bh), vec2<f32>(-bw,  bh),
        vec2<f32>(-bw,  bh), vec2<f32>( bw, -bh), vec2<f32>( bw,  bh)
    );
    // UV (0,0) = top-left of canvas (world: -bw, +bh), (1,1) = bottom-right (world: +bw, -bh)
    let uvs = array<vec2<f32>, 6>(
        vec2<f32>(0.0, 1.0), vec2<f32>(1.0, 1.0), vec2<f32>(0.0, 0.0),
        vec2<f32>(0.0, 0.0), vec2<f32>(1.0, 1.0), vec2<f32>(1.0, 0.0)
    );
    var out: OverlayOut;
    out.pos = viewProj * vec4<f32>(quad[vIdx], 0.0, 1.0);
    out.uv = uvs[vIdx];
    return out;
}

@fragment
fn fs_terrain_overlay(in: OverlayOut) -> @location(0) vec4<f32> {
    let col = textureSample(tex, samp, in.uv);
    return vec4<f32>(col.rgb, col.a * overlayParams.opacity);
}

struct VelOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) speed: f32,
};

@vertex
fn vs_vel(@builtin(vertex_index) vIdx: u32, @builtin(instance_index) pIdx: u32) -> VelOut {
    var out: VelOut;
    let p = particles[pIdx];
    if (p.mass <= 0.0) {
        out.pos = vec4<f32>(-10000.0, -10000.0, 0.0, 1.0);
        out.speed = 0.0;
        return out;
    }
    let vel = p.pos - p.prevPos;
    out.speed = length(vel);
    let wp = select(p.pos, p.pos + vel * 50.0, vIdx == 1u);
    out.pos = viewProj * vec4<f32>(wp, 0.0, 1.0);
    return out;
}

@fragment
fn fs_vel(in: VelOut) -> @location(0) vec4<f32> {
    // blue (slow) → red (fast); 300x: 1 m/s ≈ orange, 5 m/s ≈ red
    let t = clamp(in.speed * 300.0, 0.0, 1.0);
    let col = mix(vec3<f32>(0.1, 0.5, 1.0), vec3<f32>(1.0, 0.1, 0.0), t);
    return vec4<f32>(col, 0.9);
}