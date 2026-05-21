// ==========================================
// COMPUTE SHADER BINDINGS (Safe from CLI schema generator)
// ==========================================

struct MpmGridNode {
    mass_liquid: atomic<u32>,
    velX_liquid: atomic<u32>,
    velY_liquid: atomic<u32>,
    mass_gas: atomic<u32>,
    velX_gas: atomic<u32>,
    velY_gas: atomic<u32>,
};

fn atomicAddF32(addr: ptr<storage, atomic<u32>, read_write>, val: f32) {
    var old_val = atomicLoad(addr);
    loop {
        let old_float = bitcast<f32>(old_val);
        let new_float = old_float + val;
        let new_uint  = bitcast<u32>(new_float);
        
        let res = atomicCompareExchangeWeak(addr, old_val, new_uint);
        if (res.exchanged) {
            break;
        }
        old_val = res.old_value;
    }
}

struct PhysicsData {
    xpbd_forces: array<atomic<i32>, 114688>,
    mpm_particles: array<MpmParticle, 30000>,
    mpm_grid: array<MpmGridNode, 16384>,
    terrain_sdf: array<f32, 131072>,
    jfa_seeds: array<vec2<f32>, 131072>,
    jfa_seeds_ping: array<vec2<f32>, 131072>,
};

@group(0) @binding(0) var<storage, read_write> particles: array<Particle>;
@group(0) @binding(1) var<storage, read_write> constraints: array<Constraint>;
@group(0) @binding(2) var<storage, read_write> obstacles: array<Obstacle>;
@group(0) @binding(3) var<uniform> params: SimulationParams;
@group(0) @binding(4) var<storage, read> commands: array<u32>; // Dummy placeholder for backward layout compatibility
@group(0) @binding(5) var<storage, read_write> grid: array<atomic<i32>>;
@group(0) @binding(6) var<storage, read_write> next_node: array<i32>;
@group(0) @binding(7) var<storage, read> queries: array<Query>;
@group(0) @binding(8) var<storage, read_write> queryResults: array<QueryResult>;
@group(0) @binding(9) var<storage, read> particlesSnap: array<Particle>;
@group(0) @binding(10) var<storage, read_write> physics_data: PhysicsData;

const MPM_FP_SCALE: f32 = 1048576.0;

// ==========================================
// HELPER FUNCTIONS
// ==========================================

fn getInvMass(i: u32) -> f32 {
    let p = particles[i];
    // Bit 17 (bit 1 of flags starting at 16) is 'isSimAlways'
    if (params.isPaused == 1u && ((p.object_data >> 16u) & 2u) == 0u) { return 0.0; }
    if (p.mass <= 0.0) { return 0.0; }
    return 1.0 / p.mass;
}

fn getCellIDClamp(pos: vec2<f32>) -> vec2<i32> {
    // cellSize must be >= max interaction distance (radius * 2 = 1.0)
    let cellSize = 1.0; let gridW = 64i; let gridH = 64i;
    // Using offset 32 to center the 64x64 grid on the world origin
    let x = clamp(i32(floor((pos.x + 32.0) / cellSize)), 0, gridW - 1);
    let y = clamp(i32(floor((pos.y + 32.0) / cellSize)), 0, gridH - 1);
    return vec2<i32>(x, y);
}

fn sample_terrain_sdf(world_pos: vec2<f32>) -> vec3<f32> {
    let cw = 256.0;
    let ch = 512.0;
    let w_width = 51.2;
    let w_height = 102.4;
    
    let cx = ((world_pos.x / (w_width * 0.5)) + 1.0) * 0.5 * cw;
    let cy = (1.0 - (world_pos.y / (w_height * 0.5))) * 0.5 * ch;
    
    if (cx < 0.0 || cx >= cw - 1.0 || cy < 0.0 || cy >= ch - 1.0) {
        return vec3<f32>(1000.0, 0.0, 1.0);
    }
    
    let x0 = u32(floor(cx));
    let x1 = x0 + 1u;
    let y0 = u32(floor(cy));
    let y1 = y0 + 1u;
    
    let fx = cx - f32(x0);
    let fy = cy - f32(y0);
    
    let w = u32(cw);
    let d00 = physics_data.terrain_sdf[y0 * w + x0];
    let d10 = physics_data.terrain_sdf[y0 * w + x1];
    let d01 = physics_data.terrain_sdf[y1 * w + x0];
    let d11 = physics_data.terrain_sdf[y1 * w + x1];
    
    let d_bot = mix(d00, d10, fx);
    let d_top = mix(d01, d11, fx);
    let dist = mix(d_bot, d_top, fy);
    
    let dx = mix(d10 - d00, d11 - d01, fy);
    let dy = mix(d01 - d00, d11 - d10, fx);
    
    let n = normalize(vec2<f32>(dx, -dy) + 1e-5);
    
    return vec3<f32>(dist, n.x, n.y);
}
