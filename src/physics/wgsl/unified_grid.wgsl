// Unified Eulerian grid kernels. structs_unified.wgsl is prepended (provides GridCell,
// UnifiedSimulationParams). GridCell field order is alphabetical (generator-sorted) — read
// fields by name, never assume layout. All tunables come from `params` (no WGSL const defaults).

@group(0) @binding(0) var<storage, read> gridIn: array<GridCell>;
@group(0) @binding(1) var<storage, read_write> gridOut: array<GridCell>;
@group(0) @binding(2) var<uniform> params: UnifiedSimulationParams;

const GRID_W: u32 = 256u;
const GRID_H: u32 = 512u;
const MAX_DENSITY: f32 = 1.0; // saturation cap (engineering constant, not a user setting)

fn idxOf(c: vec2<u32>) -> u32 {
    let cc = clamp(c, vec2<u32>(0u), vec2<u32>(GRID_W - 1u, GRID_H - 1u));
    return cc.y * GRID_W + cc.x;
}
fn leftOf(c: vec2<u32>) -> vec2<u32>  { return vec2<u32>(select(c.x - 1u, 0u, c.x == 0u), c.y); }
fn rightOf(c: vec2<u32>) -> vec2<u32> { return vec2<u32>(min(c.x + 1u, GRID_W - 1u), c.y); }
fn belowOf(c: vec2<u32>) -> vec2<u32> { return vec2<u32>(c.x, select(c.y - 1u, 0u, c.y == 0u)); }
fn aboveOf(c: vec2<u32>) -> vec2<u32> { return vec2<u32>(c.x, min(c.y + 1u, GRID_H - 1u)); }

// ---- F0 foundation (kept): proves WGSL GridCell layout == CPU codec ----
@compute @workgroup_size(64)
fn foundation_test(@builtin(global_invocation_id) gid: vec3<u32>) {
    let i = gid.x;
    if (i >= GRID_W * GRID_H) { return; }
    var c = gridIn[i];
    c.gas_u = c.water_density * 2.0;
    c.gas_v = c.solid + 1.0;
    gridOut[i] = c;
}

// ---- Water MAC solver (F1) on GridCell.water_* ----

// Rock-aware bilinear: rock cells (solid=0) get zero weight, remaining renormalized.
// Returns (density, pressure, u, v).
fn sampleWater(uv: vec2<f32>) -> vec4<f32> {
    let coords = clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)) * vec2<f32>(f32(GRID_W), f32(GRID_H)) - 0.5;
    let iuv = vec2<u32>(clamp(vec2<i32>(floor(coords)), vec2<i32>(0), vec2<i32>(i32(GRID_W) - 2, i32(GRID_H) - 2)));
    let f = fract(coords);
    let c00 = gridIn[idxOf(iuv)];
    let c10 = gridIn[idxOf(iuv + vec2<u32>(1u, 0u))];
    let c01 = gridIn[idxOf(iuv + vec2<u32>(0u, 1u))];
    let c11 = gridIn[idxOf(iuv + vec2<u32>(1u, 1u))];
    let w00 = (1.0 - f.x) * (1.0 - f.y) * c00.solid;
    let w10 = f.x         * (1.0 - f.y) * c10.solid;
    let w01 = (1.0 - f.x) * f.y         * c01.solid;
    let w11 = f.x         * f.y         * c11.solid;
    let tw = w00 + w10 + w01 + w11;
    if (tw < 1e-4) { return vec4<f32>(0.0); }
    let v00 = vec4<f32>(c00.water_density, c00.water_pressure, c00.water_u, c00.water_v);
    let v10 = vec4<f32>(c10.water_density, c10.water_pressure, c10.water_u, c10.water_v);
    let v01 = vec4<f32>(c01.water_density, c01.water_pressure, c01.water_u, c01.water_v);
    let v11 = vec4<f32>(c11.water_density, c11.water_pressure, c11.water_u, c11.water_v);
    return (v00 * w00 + v10 * w10 + v01 * w01 + v11 * w11) / tw;
}

fn worldSize() -> vec2<f32> {
    return vec2<f32>(params.worldBounds.z - params.worldBounds.x, params.worldBounds.w - params.worldBounds.y);
}

// Closed box: interior fluid, outer ring solid. (Terrain coupling lands in F4.)
@compute @workgroup_size(8, 8)
fn water_voxelize(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= GRID_W || id.y >= GRID_H) { return; }
    let idx = idxOf(id.xy);
    var solidVal = 1.0;
    if (id.x == 0u || id.x >= GRID_W - 1u || id.y == 0u || id.y >= GRID_H - 1u) { solidVal = 0.0; }
    gridOut[idx] = gridIn[idx];
    gridOut[idx].solid = solidVal;
}

@compute @workgroup_size(8, 8)
fn water_advect(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= GRID_W || id.y >= GRID_H) { return; }
    let idx = idxOf(id.xy);
    let cell = gridIn[idx];
    if (cell.solid < 0.5) {
        gridOut[idx] = cell;
        gridOut[idx].water_density = 0.0;
        gridOut[idx].water_u = 0.0;
        gridOut[idx].water_v = 0.0;
        return;
    }
    let uv = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(f32(GRID_W), f32(GRID_H));
    let uLeft = gridIn[idxOf(leftOf(id.xy))].water_u;
    let vBottom = gridIn[idxOf(belowOf(id.xy))].water_v;
    let vel = vec2<f32>(0.5 * (uLeft + cell.water_u), 0.5 * (vBottom + cell.water_v));
    let backUv = uv - (vel * params.dt) / worldSize();
    let s = sampleWater(backUv);
    gridOut[idx] = cell;
    gridOut[idx].water_density = clamp(s.x * params.waterDensityDissipation, 0.0, MAX_DENSITY);
    gridOut[idx].water_u = s.z * params.waterVelocityDissipation;
    gridOut[idx].water_v = s.w * params.waterVelocityDissipation;
}

@compute @workgroup_size(8, 8)
fn water_forces(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= GRID_W || id.y >= GRID_H) { return; }
    let idx = idxOf(id.xy);
    var cell = gridIn[idx];
    if (cell.solid < 0.5) { gridOut[idx] = cell; return; }

    // Gravity only on fluid cells (free-surface). Air cells stay neutral.
    if (cell.water_density > params.waterThreshold) {
        cell.water_v += params.gravity.y * params.dt;
    }

    if (params.waterBrushActive == 1u) {
        let uv = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(f32(GRID_W), f32(GRID_H));
        let worldPos = vec2<f32>(
            mix(params.worldBounds.x, params.worldBounds.z, uv.x),
            mix(params.worldBounds.y, params.worldBounds.w, uv.y));
        let dist = distance(worldPos, params.waterBrushPos);
        if (dist < params.waterBrushRadius) {
            cell.water_density += (1.0 - dist / params.waterBrushRadius) * params.dt * params.waterBrushStrength;
            cell.water_v -= 3.0 * params.dt;
        }
    }
    cell.water_density = clamp(cell.water_density, 0.0, MAX_DENSITY);

    // CFL clamp: cap velocity to ~1 cell/step so advection stays stable.
    let cellW = worldSize().x / f32(GRID_W);
    let cellH = worldSize().y / f32(GRID_H);
    cell.water_u = clamp(cell.water_u, -cellW / params.dt, cellW / params.dt);
    cell.water_v = clamp(cell.water_v, -cellH / params.dt, cellH / params.dt);

    gridOut[idx] = cell;
}

@compute @workgroup_size(8, 8)
fn water_divergence(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= GRID_W || id.y >= GRID_H) { return; }
    let idx = idxOf(id.xy);
    var cell = gridIn[idx];
    if (cell.solid < 0.5) { gridOut[idx] = cell; return; }
    let uL = gridIn[idxOf(leftOf(id.xy))].water_u;
    let vB = gridIn[idxOf(belowOf(id.xy))].water_v;
    cell.div = (cell.water_u - uL + cell.water_v - vB);
    gridOut[idx] = cell;
}

@compute @workgroup_size(8, 8)
fn water_pressure(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= GRID_W || id.y >= GRID_H) { return; }
    let idx = idxOf(id.xy);
    var cell = gridIn[idx];
    if (cell.solid < 0.5) { gridOut[idx] = cell; return; }
    // Air (Dirichlet p=0) — makes water flow toward empty space.
    if (cell.water_density <= params.waterThreshold) {
        cell.water_pressure = 0.0;
        gridOut[idx] = cell;
        return;
    }
    let pL = gridIn[idxOf(leftOf(id.xy))];
    let pR = gridIn[idxOf(rightOf(id.xy))];
    let pB = gridIn[idxOf(belowOf(id.xy))];
    let pT = gridIn[idxOf(aboveOf(id.xy))];
    var sumP = 0.0;
    var count = 0.0;
    if (pL.solid > 0.5) { sumP += pL.water_pressure; count += 1.0; }
    if (pR.solid > 0.5) { sumP += pR.water_pressure; count += 1.0; }
    if (pB.solid > 0.5) { sumP += pB.water_pressure; count += 1.0; }
    if (pT.solid > 0.5) { sumP += pT.water_pressure; count += 1.0; }
    if (count > 0.0) { cell.water_pressure = (sumP - cell.div) / count; } else { cell.water_pressure = 0.0; }
    gridOut[idx] = cell;
}

@compute @workgroup_size(8, 8)
fn water_gradient(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= GRID_W || id.y >= GRID_H) { return; }
    let idx = idxOf(id.xy);
    var cell = gridIn[idx];
    if (cell.solid < 0.5) { gridOut[idx] = cell; return; }
    let pC = cell.water_pressure;
    let cR = gridIn[idxOf(rightOf(id.xy))];
    let cT = gridIn[idxOf(aboveOf(id.xy))];
    if (cR.solid < 0.5) { cell.water_u = 0.0; } else { cell.water_u -= (cR.water_pressure - pC) * 0.5; }
    if (cT.solid < 0.5) { cell.water_v = 0.0; } else { cell.water_v -= (cT.water_pressure - pC) * 0.5; }
    if (id.x == 0u || id.x >= GRID_W - 2u) { cell.water_u = 0.0; }
    if (id.y == 0u || id.y >= GRID_H - 2u) { cell.water_v = 0.0; }
    gridOut[idx] = cell;
}
