struct SmokeParams {
    dt: f32,
    buoyancy: f32,
    dissipation: f32,
    numEmitters: u32,
    viewProj: mat4x4<f32>,
    worldBounds: vec4<f32>,
    time: f32,
    pad0: f32,
    pad1: f32,
};

struct Emitter {
    pos: vec2<f32>,
    radius: f32,
    density: f32,
    color: vec3<f32>,
    pad: f32,
};

@group(0) @binding(0) var<storage, read> gridIn: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> gridOut: array<vec4<f32>>;
@group(0) @binding(2) var<uniform> params: SmokeParams;
@group(0) @binding(3) var<storage, read> emitters: array<Emitter>;
@group(0) @binding(4) var<storage, read_write> divergence: array<f32>;
@group(0) @binding(5) var<storage, read> pressureIn: array<f32>;
@group(0) @binding(6) var<storage, read_write> pressureOut: array<f32>;

const GRID_RES: u32 = 256u;

fn getIdx(c: vec2<u32>) -> u32 {
    let cc = clamp(c, vec2<u32>(0u), vec2<u32>(GRID_RES - 1u));
    return cc.y * GRID_RES + cc.x;
}

fn sampleGrid(uv: vec2<f32>) -> vec4<f32> {
    let coords = clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)) * f32(GRID_RES) - 0.5;
    let iuv = vec2<u32>(clamp(vec2<i32>(floor(coords)), vec2<i32>(0), vec2<i32>(i32(GRID_RES) - 2)));
    let f = fract(coords);
    let d00 = gridIn[getIdx(iuv)];
    let d10 = gridIn[getIdx(iuv + vec2(1u, 0u))];
    let d01 = gridIn[getIdx(iuv + vec2(0u, 1u))];
    let d11 = gridIn[getIdx(iuv + vec2(1u, 1u))];
    return mix(mix(d00, d10, f.x), mix(d01, d11, f.x), f.y);
}

@compute @workgroup_size(8, 8)
fn advect(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= GRID_RES || id.y >= GRID_RES) { return; }
    let idx = getIdx(id.xy);
    let uv = (vec2<f32>(id.xy) + 0.5) / f32(GRID_RES);
    let current = gridIn[idx];
    let backtrackedUV = uv - (current.yz * params.dt * 0.5);
    var advected = sampleGrid(backtrackedUV);
    let worldPos = vec2<f32>(mix(params.worldBounds.x, params.worldBounds.z, uv.x), mix(params.worldBounds.y, params.worldBounds.w, uv.y));
    for (var i = 0u; i < params.numEmitters; i++) {
        let e = emitters[i];
        let d = distance(worldPos, e.pos);
        if (d < e.radius) {
            let strength = e.density * (1.0 - d / e.radius);
            advected.x += strength * params.dt * 10.0;
            advected.z += strength * params.dt * 5.0;
        }
    }
    gridOut[idx] = vec4<f32>(advected.x * params.dissipation, advected.y * params.dissipation, advected.z * params.dissipation, 0.0);
}

@compute @workgroup_size(8, 8)
fn applyForces(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= GRID_RES || id.y >= GRID_RES) { return; }
    let idx = getIdx(id.xy);
    var val = gridIn[idx];
    val.z += val.x * params.buoyancy * params.dt;
    gridOut[idx] = val;
}

@compute @workgroup_size(8, 8)
fn computeDivergence(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= GRID_RES || id.y >= GRID_RES) { return; }
    let xL = gridIn[getIdx(id.xy - vec2(1u, 0u))].y;
    let xR = gridIn[getIdx(id.xy + vec2(1u, 0u))].y;
    let yB = gridIn[getIdx(id.xy - vec2(0u, 1u))].z;
    let yT = gridIn[getIdx(id.xy + vec2(0u, 1u))].z;
    divergence[getIdx(id.xy)] = 0.5 * (xR - xL + yT - yB);
}

@compute @workgroup_size(8, 8)
fn pressureJacobi(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= GRID_RES || id.y >= GRID_RES) { return; }
    let idx = getIdx(id.xy);
    let pL = pressureIn[getIdx(id.xy - vec2(1u, 0u))];
    let pR = pressureIn[getIdx(id.xy + vec2(1u, 0u))];
    let pB = pressureIn[getIdx(id.xy - vec2(0u, 1u))];
    let pT = pressureIn[getIdx(id.xy + vec2(0u, 1u))];
    pressureOut[idx] = (pL + pR + pB + pT - divergence[idx]) * 0.25;
}

@compute @workgroup_size(8, 8)
fn subtractGradient(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= GRID_RES || id.y >= GRID_RES) { return; }
    let idx = getIdx(id.xy);
    let pL = pressureIn[getIdx(id.xy - vec2(1u, 0u))];
    let pR = pressureIn[getIdx(id.xy + vec2(1u, 0u))];
    let pB = pressureIn[getIdx(id.xy - vec2(0u, 1u))];
    let pT = pressureIn[getIdx(id.xy + vec2(0u, 1u))];
    var val = gridIn[idx];
    val.y -= 0.5 * (pR - pL);
    val.z -= 0.5 * (pT - pB);
    if(id.x == 0u || id.x == GRID_RES-1u) { val.y = 0.0; }
    if(id.y == 0u || id.y == GRID_RES-1u) { val.z = 0.0; }
    gridOut[idx] = val;
}

@compute @workgroup_size(8, 8)
fn clearPressure(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= GRID_RES || id.y >= GRID_RES) { return; }
    pressureOut[getIdx(id.xy)] = 0.0;
}

struct VertexOutput {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_smoke(@builtin(vertex_index) vertexIdx: u32) -> VertexOutput {
    var out: VertexOutput;
    let quad = array<vec2<f32>, 6>(vec2<f32>(-1, -1), vec2<f32>(1, -1), vec2<f32>(-1, 1), vec2<f32>(-1, 1), vec2<f32>(1, -1), vec2<f32>(1, 1));
    let p = quad[vertexIdx];
    out.uv = (p + 1.0) * 0.5;
    let worldPos = vec2<f32>(mix(params.worldBounds.x, params.worldBounds.z, out.uv.x), mix(params.worldBounds.y, params.worldBounds.w, out.uv.y));
    out.pos = params.viewProj * vec4<f32>(worldPos, 0.0, 1.0);
    return out;
}

@fragment
fn fs_smoke(in: VertexOutput) -> @location(0) vec4<f32> {
    let d = sampleGrid(in.uv).x;
    if (d < 0.005) { discard; }
    return vec4<f32>(vec3<f32>(0.5), smoothstep(0.0, 1.0, d) * 0.6);
}