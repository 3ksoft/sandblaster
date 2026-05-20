struct WaterParams {
    dt: f32,
    gravity: f32,
    densityDissipation: f32,
    velocityDissipation: f32,
    viewProj: mat4x4<f32>,
    worldBounds: vec4<f32>,
    gridWidth: u32,
    gridHeight: u32,
    brushPos: vec2<f32>,
    brushRadius: f32,
    brushActive: u32,
    waterThreshold: f32,
    brushStrength: f32,
    vaporBuoyancy: f32,
    vaporDissipation: f32,
    renderThreshold: f32,
    vaporThreshold: f32,
};

struct Cell {
    u: f32,
    v: f32,
    pressure: f32,
    density: f32,
    solid: f32,
    div: f32,
    vapor: f32,
    _pad2: f32,
};

@group(0) @binding(0) var<storage, read> gridIn: array<Cell>;
@group(0) @binding(1) var<storage, read_write> gridOut: array<Cell>;
@group(0) @binding(2) var<uniform> params: WaterParams;
@group(0) @binding(3) var terrainTex: texture_2d<f32>;
@group(0) @binding(4) var texSampler: sampler;

// Saturation cap on density — without this the brush pumps cells to density 5+,
// causing huge pressure spikes that violently advect water and accelerate dilution.
const MAX_DENSITY: f32 = 1.0;

fn getIdx(c: vec2<u32>) -> u32 {
    let cc = clamp(c, vec2<u32>(0u), vec2<u32>(params.gridWidth - 1u, params.gridHeight - 1u));
    return cc.y * params.gridWidth + cc.x;
}

// Boundary-safe neighbor lookups — saturate at edges (Neumann/no-flow) instead
// of wrapping via u32 underflow.
fn leftOf(c: vec2<u32>) -> vec2<u32>   { return vec2<u32>(select(c.x - 1u, 0u, c.x == 0u), c.y); }
fn rightOf(c: vec2<u32>) -> vec2<u32>  { return vec2<u32>(min(c.x + 1u, params.gridWidth - 1u), c.y); }
fn belowOf(c: vec2<u32>) -> vec2<u32>  { return vec2<u32>(c.x, select(c.y - 1u, 0u, c.y == 0u)); }
fn aboveOf(c: vec2<u32>) -> vec2<u32>  { return vec2<u32>(c.x, min(c.y + 1u, params.gridHeight - 1u)); }

fn isWater(cell: Cell) -> bool { return cell.solid > 0.5 && cell.density > params.waterThreshold; }

struct Sampled {
    density: f32,
    pressure: f32,
    u: f32,
    v: f32,
    vapor: f32,
};

fn sampleGridFull(uv: vec2<f32>) -> Sampled {
    let coords = clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)) * vec2<f32>(f32(params.gridWidth), f32(params.gridHeight)) - 0.5;
    let iuv = vec2<u32>(clamp(vec2<i32>(floor(coords)), vec2<i32>(0), vec2<i32>(i32(params.gridWidth) - 2, i32(params.gridHeight) - 2)));
    let f = fract(coords);

    let c00 = gridIn[getIdx(iuv)];
    let c10 = gridIn[getIdx(iuv + vec2<u32>(1u, 0u))];
    let c01 = gridIn[getIdx(iuv + vec2<u32>(0u, 1u))];
    let c11 = gridIn[getIdx(iuv + vec2<u32>(1u, 1u))];

    // Rock-aware bilinear: rock cells get zero weight, remaining renormalized.
    // Don't mask out air — air cells legitimately carry zero density into the average
    // (otherwise water at the interface duplicates itself, which kills flow entirely).
    let w00 = (1.0 - f.x) * (1.0 - f.y) * c00.solid;
    let w10 = f.x         * (1.0 - f.y) * c10.solid;
    let w01 = (1.0 - f.x) * f.y         * c01.solid;
    let w11 = f.x         * f.y         * c11.solid;
    let totalW = w00 + w10 + w01 + w11;

    if (totalW < 1e-4) {
        return Sampled(0.0, 0.0, 0.0, 0.0, 0.0);
    }

    let v00 = vec4<f32>(c00.density, c00.pressure, c00.u, c00.v);
    let v10 = vec4<f32>(c10.density, c10.pressure, c10.u, c10.v);
    let v01 = vec4<f32>(c01.density, c01.pressure, c01.u, c01.v);
    let v11 = vec4<f32>(c11.density, c11.pressure, c11.u, c11.v);

    let m = (v00 * w00 + v10 * w10 + v01 * w01 + v11 * w11) / totalW;
    let vap = (c00.vapor * w00 + c10.vapor * w10 + c01.vapor * w01 + c11.vapor * w11) / totalW;
    return Sampled(m.x, m.y, m.z, m.w, vap);
}

fn sampleDensity(uv: vec2<f32>) -> f32 {
    return sampleGridFull(uv).density;
}

@compute @workgroup_size(16, 16)
fn voxelize(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= params.gridWidth || id.y >= params.gridHeight) { return; }
    let idx = getIdx(id.xy);
    let uv = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(f32(params.gridWidth), f32(params.gridHeight));
    let sampleUv = vec2<f32>(uv.x, 1.0 - uv.y);
    let col = textureSampleLevel(terrainTex, texSampler, sampleUv, 0.0);
    
    var solidVal = 1.0;
    if (col.a > 0.1) {
        solidVal = 0.0;
    }

    // Closed box: force the outermost ring of cells to solid so fluid can never leave
    // the domain regardless of what the terrain mask says at the edges.
    if (id.x == 0u || id.x >= params.gridWidth - 1u || id.y == 0u || id.y >= params.gridHeight - 1u) {
        solidVal = 0.0;
    }

    gridOut[idx] = gridIn[idx];
    gridOut[idx].solid = solidVal;
}

@compute @workgroup_size(16, 16)
fn advect(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= params.gridWidth || id.y >= params.gridHeight) { return; }
    let idx = getIdx(id.xy);
    let cell = gridIn[idx];

    if (cell.solid < 0.5) {
        gridOut[idx] = cell;
        gridOut[idx].density = 0.0;
        gridOut[idx].vapor = 0.0;
        gridOut[idx].u = 0.0;
        gridOut[idx].v = 0.0;
        return;
    }

    let uv = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(f32(params.gridWidth), f32(params.gridHeight));

    // Co-located velocity estimate from staggered components (this cell + left/below neighbors).
    let uLeft = gridIn[getIdx(leftOf(id.xy))].u;
    let uRight = cell.u;
    let vBottom = gridIn[getIdx(belowOf(id.xy))].v;
    let vTop = cell.v;

    let vel = vec2<f32>(0.5 * (uLeft + uRight), 0.5 * (vBottom + vTop));
    let worldSize = vec2<f32>(params.worldBounds.z - params.worldBounds.x, params.worldBounds.w - params.worldBounds.y);
    let backUv = uv - (vel * params.dt) / worldSize;

    let sampledState = sampleGridFull(backUv);

    gridOut[idx] = cell;
    gridOut[idx].density = clamp(sampledState.density * params.densityDissipation, 0.0, MAX_DENSITY);
    gridOut[idx].vapor = sampledState.vapor;
    gridOut[idx].u = sampledState.u * params.velocityDissipation;
    gridOut[idx].v = sampledState.v * params.velocityDissipation;
}

@compute @workgroup_size(16, 16)
fn applyForces(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= params.gridWidth || id.y >= params.gridHeight) { return; }
    let idx = getIdx(id.xy);
    var cell = gridIn[idx];

    if (cell.solid < 0.5) {
        gridOut[idx] = cell;
        return;
    }

    // Gravity only acts on cells with fluid — air cells stay neutral.
    // Without this gate the pressure solver enforces hydrostatic equilibrium over the
    // entire cavity and water never flows.
    if (cell.density > params.waterThreshold) {
        cell.v += params.gravity * params.dt;
    }

    let uv = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(f32(params.gridWidth), f32(params.gridHeight));
    let worldPos = vec2<f32>(
        mix(params.worldBounds.x, params.worldBounds.z, uv.x),
        mix(params.worldBounds.y, params.worldBounds.w, uv.y)
    );

    if (params.brushActive == 1u) {
        let dist = distance(worldPos, params.brushPos);
        if (dist < params.brushRadius) {
            cell.density += (1.0 - dist / params.brushRadius) * params.dt * params.brushStrength;
            cell.v -= 3.0 * params.dt;
        }
    }

    cell.density = clamp(cell.density, 0.0, MAX_DENSITY);

    // Only genuinely-negligible water turns to vapor (vaporThreshold ≪ waterThreshold).
    // Water between vaporThreshold and waterThreshold lingers as an inert thin film
    // (no gravity/pressure, but not deleted) — this is what makes the sim less lossy.
    if (cell.density > 0.0 && cell.density <= params.vaporThreshold) {
        cell.vapor += cell.density;
        cell.density = 0.0;
    }
    cell.v += params.vaporBuoyancy * cell.vapor * params.dt;
    cell.vapor = cell.vapor * params.vaporDissipation;

    gridOut[idx] = cell;
}

@compute @workgroup_size(16, 16)
fn computeDivergence(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= params.gridWidth || id.y >= params.gridHeight) { return; }
    let idx = getIdx(id.xy);
    var cell = gridIn[idx];

    if (cell.solid < 0.5) {
        gridOut[idx] = cell;
        return;
    }

    let uL = gridIn[getIdx(leftOf(id.xy))].u;
    let uR = cell.u;
    let vB = gridIn[getIdx(belowOf(id.xy))].v;
    let vT = cell.v;

    cell.div = (uR - uL + vT - vB);
    gridOut[idx] = cell;
}

@compute @workgroup_size(16, 16)
fn pressureSolve(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= params.gridWidth || id.y >= params.gridHeight) { return; }
    let idx = getIdx(id.xy);
    var cell = gridIn[idx];

    // Rock: Neumann (pressure passes through unchanged, irrelevant to flow).
    if (cell.solid < 0.5) {
        gridOut[idx] = cell;
        return;
    }

    // Air: Dirichlet p=0. This is what makes water flow toward empty space — without
    // this BC the solver enforces hydrostatic equilibrium over the entire cavity.
    if (cell.density <= params.waterThreshold) {
        cell.pressure = 0.0;
        gridOut[idx] = cell;
        return;
    }

    let pL = gridIn[getIdx(leftOf(id.xy))];
    let pR = gridIn[getIdx(rightOf(id.xy))];
    let pB = gridIn[getIdx(belowOf(id.xy))];
    let pT = gridIn[getIdx(aboveOf(id.xy))];

    // Standard Jacobi step for the Poisson equation. Rock neighbors are dropped
    // (Neumann no-flow); air neighbors contribute their pressure (0) with full weight
    // (Dirichlet free-surface).
    var sumP = 0.0;
    var count = 0.0;

    if (pL.solid > 0.5) { sumP += pL.pressure; count += 1.0; }
    if (pR.solid > 0.5) { sumP += pR.pressure; count += 1.0; }
    if (pB.solid > 0.5) { sumP += pB.pressure; count += 1.0; }
    if (pT.solid > 0.5) { sumP += pT.pressure; count += 1.0; }

    if (count > 0.0) {
        cell.pressure = (sumP - cell.div) / count;
    } else {
        cell.pressure = 0.0;
    }

    gridOut[idx] = cell;
}

@compute @workgroup_size(16, 16)
fn subtractGradient(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= params.gridWidth || id.y >= params.gridHeight) { return; }
    let idx = getIdx(id.xy);
    var cell = gridIn[idx];

    if (cell.solid < 0.5) {
        gridOut[idx] = cell;
        return;
    }

    let pC = cell.pressure;
    let cR = gridIn[getIdx(rightOf(id.xy))];
    let cT = gridIn[getIdx(aboveOf(id.xy))];

    // u is the velocity on the right face of this cell (between this and rightOf).
    // No-flow into rock walls — zero the face velocity instead of subtracting gradient.
    if (cR.solid < 0.5) {
        cell.u = 0.0;
    } else {
        cell.u -= (cR.pressure - pC) * 0.5;
    }

    if (cT.solid < 0.5) {
        cell.v = 0.0;
    } else {
        cell.v -= (cT.pressure - pC) * 0.5;
    }

    // Domain edges.
    if (id.x == 0u || id.x >= params.gridWidth - 2u) { cell.u = 0.0; }
    if (id.y == 0u || id.y >= params.gridHeight - 2u) { cell.v = 0.0; }

    gridOut[idx] = cell;
}

struct VertexOutput {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_water(@builtin(vertex_index) vertexIdx: u32) -> VertexOutput {
    var out: VertexOutput;
    let quad = array<vec2<f32>, 6>(
        vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(-1.0, 1.0),
        vec2<f32>(-1.0, 1.0),  vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0)
    );
    let p = quad[vertexIdx];
    out.uv = (p + 1.0) * 0.5;
    let worldPos = vec2<f32>(
        mix(params.worldBounds.x, params.worldBounds.z, out.uv.x),
        mix(params.worldBounds.y, params.worldBounds.w, out.uv.y)
    );
    out.pos = params.viewProj * vec4<f32>(worldPos, 0.0, 1.0);
    return out;
}

@fragment
fn fs_water(in: VertexOutput) -> @location(0) vec4<f32> {
    let s = sampleGridFull(in.uv);
    let density = s.density;
    let vapor = s.vapor;

    var color = vec3<f32>(0.0);
    var alpha = 0.0;

    // Liquid water: sharp surface, depth-tinted blue. Render threshold is decoupled from
    // the sim's free-surface threshold so thin films still draw without destabilizing the solver.
    if (density >= params.renderThreshold) {
        let depthT = smoothstep(0.1, 0.7, density);
        color = mix(vec3<f32>(0.35, 0.65, 0.88), vec3<f32>(0.05, 0.28, 0.6), depthT);
        alpha = smoothstep(params.renderThreshold, params.renderThreshold + 0.09, density) * 0.92;
    }

    // Water vapor: faint, soft white drifting above the surface.
    if (vapor > 0.01) {
        let va = smoothstep(0.01, 0.35, vapor) * 0.4;
        color = mix(color, vec3<f32>(0.9, 0.93, 0.96), va);
        alpha = max(alpha, va);
    }

    if (alpha < 0.01) { discard; }
    return vec4<f32>(color, alpha);
}