Oto kompletny, gotowy do przekopiowania kod shadera (bez żadnych skrótów i wielokropków). Zawiera wszystkie funkcje symulacji płynów oraz zaktualizowaną logikę emitera i renderowania, o której rozmawialiśmy.

Zwróciłem też uwagę na detale w WGSL (np. poprawne typowanie przy dodawaniu czasu do wektora w funkcji szumu), żeby kompilator WebGPU nie rzucał błędami.

```wgsl
// ==========================================
// TUNING CONSTANTS
// ==========================================
const EMISSION_STRENGTH: f32 = 18.0;    // How much smoke density is created
const RISE_SPEED: f32        = 12.0;    // Initial upward velocity "kick"
const TURBULENCE: f32        = 4.5;     // Random horizontal jitter at source
const PULSE_SPEED: f32       = 4.0;     // How fast the smoke "puffs" (sin wave)
const PULSE_INTENSITY: f32   = 0.4;     // Variation in puff size (0.0 to 1.0)
const DENSITY_EXPONENT: f32  = 2.5;     // Higher = sharper edges, Lower = softer/foggier
const SMOKE_BRIGHTNESS: f32  = 0.6;     // Base color (0.0 to 1.0)
const SMOKE_OPACITY: f32     = 0.7;     // Max transparency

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

// Simple hash function for pseudo-random noise
fn hash(p: vec2<f32>) -> f32 {
    let p2 = fract(p * vec2<f32>(123.34, 456.21));
    let p3 = p2 + dot(p2, p2 + 45.32);
    return fract(p3.x * p3.y);
}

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

// ==========================================
// COMPUTE SHADERS (Fluid Simulation)
// ==========================================

@compute @workgroup_size(8, 8)
fn advect(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= GRID_RES || id.y >= GRID_RES) { return; }
    let idx = getIdx(id.xy);
    let uv = (vec2<f32>(id.xy) + 0.5) / f32(GRID_RES);
    let current = gridIn[idx];
    
    // Advection back-tracing
    let backtrackedUV = uv - (current.yz * params.dt * 0.5);
    var advected = sampleGrid(backtrackedUV);
    
    let worldPos = vec2<f32>(
        mix(params.worldBounds.x, params.worldBounds.z, uv.x), 
        mix(params.worldBounds.y, params.worldBounds.w, uv.y)
    );

    // Emitters Logic with noise and pulsing
    for (var i = 0u; i < params.numEmitters; i++) {
        let e = emitters[i];
        let d = distance(worldPos, e.pos);
        
        if (d < e.radius) {
            // 1. Noise offset by time to create evolving grain
            let timeOffset = vec2<f32>(params.time * 2.0, params.time * 1.5);
            let n = hash(worldPos + timeOffset);
            
            // 2. Sine wave pulse for billowy effect
            let pulse = sin(params.time * PULSE_SPEED) * PULSE_INTENSITY + (1.0 - PULSE_INTENSITY);
            
            // 3. Smooth falloff from center of emitter
            let falloff = pow(1.0 - d / e.radius, 2.0);
            let finalStrength = e.density * falloff * pulse * (0.8 + 0.2 * n);

            // Apply to Density (x) and Velocity (y, z)
            advected.x += finalStrength * params.dt * EMISSION_STRENGTH;
            advected.y += (n - 0.5) * TURBULENCE * finalStrength; // Random Left/Right movement
            advected.z += RISE_SPEED * finalStrength * params.dt; // Upward directional push
        }
    }
    
    gridOut[idx] = vec4<f32>(
        advected.x * params.dissipation, 
        advected.y * params.dissipation, 
        advected.z * params.dissipation, 
        0.0
    );
}

@compute @workgroup_size(8, 8)
fn applyForces(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= GRID_RES || id.y >= GRID_RES) { return; }
    let idx = getIdx(id.xy);
    var val = gridIn[idx];
    
    // Thermal Buoyancy: Density (x) pushes Velocity Y (z in vec4) upwards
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
    
    // Boundary conditions
    if(id.x == 0u || id.x == GRID_RES - 1u) { val.y = 0.0; }
    if(id.y == 0u || id.y == GRID_RES - 1u) { val.z = 0.0; }
    
    gridOut[idx] = val;
}

@compute @workgroup_size(8, 8)
fn clearPressure(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= GRID_RES || id.y >= GRID_RES) { return; }
    pressureOut[getIdx(id.xy)] = 0.0;
}

// ==========================================
// RENDER SHADERS (Visualization)
// ==========================================

struct VertexOutput {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_smoke(@builtin(vertex_index) vertexIdx: u32) -> VertexOutput {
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
fn fs_smoke(in: VertexOutput) -> @location(0) vec4<f32> {
    let d = sampleGrid(in.uv).x;
    
    // Performance optimization: discard completely empty pixels
    if (d < 0.001) { discard; }

    // Exponential falloff creates physically accurate light absorption 
    // This gives the "soft edges" and transitional state
    let alpha = 1.0 - exp(-d * DENSITY_EXPONENT);
    
    // Subtly darken the smoke where it is thickest for fake self-shadowing
    let finalColor = mix(
        vec3<f32>(SMOKE_BRIGHTNESS), 
        vec3<f32>(SMOKE_BRIGHTNESS * 0.5), 
        d * 0.3
    );
    
    return vec4<f32>(finalColor, alpha * SMOKE_OPACITY);
}
```

**Krótkie przypomnienie (w razie czego):**
Aby ta symulacja działała prawidłowo po stronie Twojego kodu JS/Rust, musisz pamiętać o poprawnym dispatchowaniu (uruchamianiu) tych shaderów w odpowiedniej kolejności i o tzw. "ping-pongingu" buforów pomiędzy odczytem a zapisem:
1. `advect`
2. `applyForces`
3. `clearPressure`
4. Pętla np. 20-40 razy `pressureJacobi` (zmieniając miejscami `pressureIn` i `pressureOut`)
5. `subtractGradient`
(Pomiędzy krokami symulacji `gridIn` i `gridOut` również muszą zamieniać się rolami po stronie CPU).