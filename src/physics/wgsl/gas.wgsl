struct GasParams {
    dt: f32,
    buoyancyThermal: f32,
    buoyancySpecies: f32,
    ambientTemp: f32,
    ignitionTemp: f32,
    reactionRate: f32,
    heatRelease: f32,
    minGasDensity: f32,
    viewProj: mat4x4<f32>,
    worldBounds: vec4<f32>,
    gridWidth: u32,
    gridHeight: u32,
    brushPos: vec2<f32>,
    brushRadius: f32,
    brushType: u32, // 1: add_methane, 2: ignite
};

struct GasCell {
    density: f32,
    pressure: f32,
    temp: f32,
    div: f32,
    o2: f32,
    ch4: f32,
    co2: f32,
    h2o: f32,
    vel_x: f32,
    vel_y: f32,
    solid: f32,   // 1.0 = gas, 0.0 = rock. Stable across the frame, never overwritten by the solver.
    _pad2: f32,
};

@group(0) @binding(0) var<storage, read> gridIn: array<GasCell>;
@group(0) @binding(1) var<storage, read_write> gridOut: array<GasCell>;
@group(0) @binding(2) var<uniform> params: GasParams;
@group(0) @binding(3) var terrainTex: texture_2d<f32>;
@group(0) @binding(4) var texSampler: sampler;

fn getIdx(c: vec2<u32>) -> u32 {
    let cc = clamp(c, vec2<u32>(0u), vec2<u32>(params.gridWidth - 1u, params.gridHeight - 1u));
    return cc.y * params.gridWidth + cc.x;
}

// Boundary-safe neighbor lookups — saturate at edges instead of u32 underflow.
fn leftOf(c: vec2<u32>) -> vec2<u32>   { return vec2<u32>(select(c.x - 1u, 0u, c.x == 0u), c.y); }
fn rightOf(c: vec2<u32>) -> vec2<u32>  { return vec2<u32>(min(c.x + 1u, params.gridWidth - 1u), c.y); }
fn belowOf(c: vec2<u32>) -> vec2<u32>  { return vec2<u32>(c.x, select(c.y - 1u, 0u, c.y == 0u)); }
fn aboveOf(c: vec2<u32>) -> vec2<u32>  { return vec2<u32>(c.x, min(c.y + 1u, params.gridHeight - 1u)); }

struct Sampled {
    density: f32,
    temp: f32,
    o2: f32,
    ch4: f32,
    co2: f32,
    h2o: f32,
    vel_x: f32,
    vel_y: f32,
};

// Rock-aware bilinear: rock cells get zero weight, remaining renormalized. Without
// this, sampling near a wall would dilute gas with zeros from the rock side.
fn sampleGridFull(uv: vec2<f32>) -> Sampled {
    let coords = clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)) * vec2<f32>(f32(params.gridWidth), f32(params.gridHeight)) - 0.5;
    let iuv = vec2<u32>(clamp(vec2<i32>(floor(coords)), vec2<i32>(0), vec2<i32>(i32(params.gridWidth) - 2, i32(params.gridHeight) - 2)));
    let f = fract(coords);

    let c00 = gridIn[getIdx(iuv)];
    let c10 = gridIn[getIdx(iuv + vec2<u32>(1u, 0u))];
    let c01 = gridIn[getIdx(iuv + vec2<u32>(0u, 1u))];
    let c11 = gridIn[getIdx(iuv + vec2<u32>(1u, 1u))];

    let w00 = (1.0 - f.x) * (1.0 - f.y) * c00.solid;
    let w10 = f.x         * (1.0 - f.y) * c10.solid;
    let w01 = (1.0 - f.x) * f.y         * c01.solid;
    let w11 = f.x         * f.y         * c11.solid;
    let totalW = w00 + w10 + w01 + w11;

    if (totalW < 1e-4) {
        return Sampled(0.0, params.ambientTemp, 0.28, 0.0, 0.0, 0.0, 0.0, 0.0);
    }

    let b1_00 = vec4<f32>(c00.density, c00.temp, c00.o2, c00.ch4);
    let b1_10 = vec4<f32>(c10.density, c10.temp, c10.o2, c10.ch4);
    let b1_01 = vec4<f32>(c01.density, c01.temp, c01.o2, c01.ch4);
    let b1_11 = vec4<f32>(c11.density, c11.temp, c11.o2, c11.ch4);

    let b2_00 = vec4<f32>(c00.co2, c00.h2o, c00.vel_x, c00.vel_y);
    let b2_10 = vec4<f32>(c10.co2, c10.h2o, c10.vel_x, c10.vel_y);
    let b2_01 = vec4<f32>(c01.co2, c01.h2o, c01.vel_x, c01.vel_y);
    let b2_11 = vec4<f32>(c11.co2, c11.h2o, c11.vel_x, c11.vel_y);

    let b1 = (b1_00 * w00 + b1_10 * w10 + b1_01 * w01 + b1_11 * w11) / totalW;
    let b2 = (b2_00 * w00 + b2_10 * w10 + b2_01 * w01 + b2_11 * w11) / totalW;
    return Sampled(b1.x, b1.y, b1.z, b1.w, b2.x, b2.y, b2.z, b2.w);
}

@compute @workgroup_size(16, 16)
fn voxelize(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= params.gridWidth || id.y >= params.gridHeight) { return; }
    let idx = getIdx(id.xy);
    let uv = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(f32(params.gridWidth), f32(params.gridHeight));
    
    let sampleUv = vec2<f32>(uv.x, 1.0 - uv.y);
    let col = textureSampleLevel(terrainTex, texSampler, sampleUv, 0.0);
    
    var solidVal = 1.0; // Air
    if (col.a > 0.1) {
        solidVal = 0.0; // Solid
    }

    // Closed box: force the outermost ring of cells to solid so gas can never leave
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
        gridOut[idx].ch4 = 0.0;
        gridOut[idx].o2 = 0.0;
        gridOut[idx].co2 = 0.0;
        gridOut[idx].h2o = 0.0;
        gridOut[idx].vel_x = 0.0;
        gridOut[idx].vel_y = 0.0;
        return;
    }

    let uv = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(f32(params.gridWidth), f32(params.gridHeight));
    let vel = vec2<f32>(cell.vel_x, cell.vel_y);
    let worldSize = vec2<f32>(params.worldBounds.z - params.worldBounds.x, params.worldBounds.w - params.worldBounds.y);
    let backUv = uv - (vel * params.dt) / worldSize;

    let s = sampleGridFull(backUv);

    gridOut[idx] = cell;
    gridOut[idx].density = s.density;
    gridOut[idx].temp = s.temp;
    gridOut[idx].o2 = s.o2;
    gridOut[idx].ch4 = s.ch4;
    gridOut[idx].co2 = s.co2;
    gridOut[idx].h2o = s.h2o;
    gridOut[idx].vel_x = s.vel_x * 0.995;
    gridOut[idx].vel_y = s.vel_y * 0.995;
}

@compute @workgroup_size(16, 16)
fn updateState(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= params.gridWidth || id.y >= params.gridHeight) { return; }
    let idx = getIdx(id.xy);
    var cell = gridIn[idx];

    if (cell.solid < 0.5) {
        gridOut[idx] = cell;
        return;
    }
    
    // 1. User brush interactions
    let uv = (vec2<f32>(id.xy) + 0.5) / vec2<f32>(f32(params.gridWidth), f32(params.gridHeight));
    let worldPos = vec2<f32>(
        mix(params.worldBounds.x, params.worldBounds.z, uv.x),
        mix(params.worldBounds.y, params.worldBounds.w, uv.y)
    );
    
    if (params.brushType == 1u) { // add_methane
        let dist = distance(worldPos, params.brushPos);
        if (dist < params.brushRadius) {
            let strength = (1.0 - dist / params.brushRadius) * params.dt * 4.0;
            cell.density += strength;
            cell.ch4 += strength;
            cell.o2 = max(0.0, cell.o2 - strength * 0.5);
        }
    } else if (params.brushType == 2u) { // ignite
        let dist = distance(worldPos, params.brushPos);
        if (dist < params.brushRadius) {
            cell.temp = max(cell.temp, params.ignitionTemp + 400.0);
        }
    }
    
    // 2. Combustion Chemical Equation: CH4 + 2 O2 -> CO2 + 2 H2O + Heat
    if (cell.temp > params.ignitionTemp) {
        let fuel = cell.ch4;
        let oxidizer = cell.o2;
        if (fuel > 0.0001 && oxidizer > 0.0001) {
            var rate = params.reactionRate * fuel * oxidizer * params.dt;
            rate = min(rate, fuel);
            rate = min(rate, oxidizer * 0.5);
            
            cell.ch4 -= rate;
            cell.o2 -= rate * 2.0;
            cell.co2 += rate;
            cell.h2o += rate * 2.0;
            cell.temp += rate * params.heatRelease;
        }
    }
    
    // 3. Thermal radiation and ambient exchange
    cell.temp -= (cell.temp - params.ambientTemp) * 0.08 * params.dt;
    
    // 4. Species Diffusion (Equalization)
    let pL = gridIn[getIdx(leftOf(id.xy))];
    let pR = gridIn[getIdx(rightOf(id.xy))];
    let pB = gridIn[getIdx(belowOf(id.xy))];
    let pT = gridIn[getIdx(aboveOf(id.xy))];

    var neighborsCount = 0.0;
    var sumCH4 = 0.0;
    var sumO2 = 0.0;
    var sumCO2 = 0.0;
    var sumTemp = 0.0;

    if (pL.solid > 0.5) { sumCH4 += pL.ch4; sumO2 += pL.o2; sumCO2 += pL.co2; sumTemp += pL.temp; neighborsCount += 1.0; }
    if (pR.solid > 0.5) { sumCH4 += pR.ch4; sumO2 += pR.o2; sumCO2 += pR.co2; sumTemp += pR.temp; neighborsCount += 1.0; }
    if (pB.solid > 0.5) { sumCH4 += pB.ch4; sumO2 += pB.o2; sumCO2 += pB.co2; sumTemp += pB.temp; neighborsCount += 1.0; }
    if (pT.solid > 0.5) { sumCH4 += pT.ch4; sumO2 += pT.o2; sumCO2 += pT.co2; sumTemp += pT.temp; neighborsCount += 1.0; }
    
    if (neighborsCount > 0.0) {
        let diffRate = 0.15 * params.dt;
        cell.ch4 += diffRate * (sumCH4 - neighborsCount * cell.ch4);
        cell.o2 += diffRate * (sumO2 - neighborsCount * cell.o2);
        cell.co2 += diffRate * (sumCO2 - neighborsCount * cell.co2);
        cell.temp += diffRate * (sumTemp - neighborsCount * cell.temp);
    }
    
    gridOut[idx] = cell;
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
    
    // Buoyancy:
    // 1. Hot air rises
    let liftThermal = params.buoyancyThermal * (cell.temp - params.ambientTemp);
    
    // 2. Methane (CH4) is lighter than air, rises. CO2 is heavier, sinks.
    let liftSpecies = params.buoyancySpecies * (cell.ch4 - cell.co2 * 0.5);
    
    cell.vel_y += (liftThermal + liftSpecies) * params.dt;
    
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

    let uL = gridIn[getIdx(leftOf(id.xy))].vel_x;
    let uR = gridIn[getIdx(rightOf(id.xy))].vel_x;
    let vB = gridIn[getIdx(belowOf(id.xy))].vel_y;
    let vT = gridIn[getIdx(aboveOf(id.xy))].vel_y;

    cell.div = 0.5 * (uR - uL + vT - vB);
    gridOut[idx] = cell;
}

@compute @workgroup_size(16, 16)
fn pressureSolve(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= params.gridWidth || id.y >= params.gridHeight) { return; }
    let idx = getIdx(id.xy);
    var cell = gridIn[idx];

    if (cell.solid < 0.5) {
        gridOut[idx] = cell;
        return;
    }

    let pL = gridIn[getIdx(leftOf(id.xy))];
    let pR = gridIn[getIdx(rightOf(id.xy))];
    let pB = gridIn[getIdx(belowOf(id.xy))];
    let pT = gridIn[getIdx(aboveOf(id.xy))];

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

    let cL = gridIn[getIdx(leftOf(id.xy))];
    let cR = gridIn[getIdx(rightOf(id.xy))];
    let cB = gridIn[getIdx(belowOf(id.xy))];
    let cT = gridIn[getIdx(aboveOf(id.xy))];

    // No-flow at internal walls: if a neighbor is rock, zero the velocity component
    // that would push gas into it rather than applying the gradient.
    if (cL.solid < 0.5 || cR.solid < 0.5) {
        cell.vel_x = 0.0;
    } else {
        cell.vel_x -= 0.5 * (cR.pressure - cL.pressure);
    }

    if (cB.solid < 0.5 || cT.solid < 0.5) {
        cell.vel_y = 0.0;
    } else {
        cell.vel_y -= 0.5 * (cT.pressure - cB.pressure);
    }

    if (id.x == 0u || id.x == params.gridWidth - 1u) { cell.vel_x = 0.0; }
    if (id.y == 0u || id.y == params.gridHeight - 1u) { cell.vel_y = 0.0; }

    gridOut[idx] = cell;
}

struct VertexOutput {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_gas(@builtin(vertex_index) vertexIdx: u32) -> VertexOutput {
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
fn fs_gas(in: VertexOutput) -> @location(0) vec4<f32> {
    let coords = in.uv * vec2<f32>(f32(params.gridWidth), f32(params.gridHeight));
    let idx = getIdx(vec2<u32>(coords));
    let cell = gridIn[idx];
    
    if (cell.solid < 0.5) { discard; }
    
    var finalColor = vec3<f32>(0.0);
    var finalAlpha = 0.0;
    
    // 1. Methane (CH4) render: faint translucent glowing green/yellow
    if (cell.ch4 > 0.02) {
        let ch4Col = vec3<f32>(0.5, 0.8, 0.1);
        let ch4Alpha = smoothstep(0.02, 0.5, cell.ch4) * 0.35;
        finalColor = mix(finalColor, ch4Col, ch4Alpha);
        finalAlpha = max(finalAlpha, ch4Alpha);
    }
    
    // 2. Fire render (Temp > 380K is warm, > 800K is fire)
    if (cell.temp > 350.0) {
        let tRatio = clamp((cell.temp - 350.0) / 600.0, 0.0, 1.0);
        let fireCol = mix(vec3<f32>(0.9, 0.2, 0.0), vec3<f32>(1.0, 0.8, 0.1), tRatio);
        let fireAlpha = tRatio * 0.8;
        finalColor = mix(finalColor, fireCol, fireAlpha);
        finalAlpha = max(finalAlpha, fireAlpha);
    }
    
    // 3. CO2/Smoke render: dark translucent grey
    if (cell.co2 > 0.02) {
        let co2Col = vec3<f32>(0.2, 0.2, 0.2);
        let co2Alpha = smoothstep(0.02, 0.6, cell.co2) * 0.45;
        finalColor = mix(finalColor, co2Col, co2Alpha);
        finalAlpha = max(finalAlpha, co2Alpha);
    }
    
    if (finalAlpha < 0.01) { discard; }
    return vec4<f32>(finalColor, finalAlpha);
}