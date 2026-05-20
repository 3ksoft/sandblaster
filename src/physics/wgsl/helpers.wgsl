// ==========================================
// COMPUTE SHADER BINDINGS (Safe from CLI schema generator)
// ==========================================

struct MpmGridNode {
    mass: atomic<i32>,
    velX: atomic<i32>,
    velY: atomic<i32>,
};

struct PhysicsData {
    xpbd_forces: array<atomic<i32>, 114688>,
    mpm_particles: array<MpmParticle, 30000>,
    mpm_grid: array<MpmGridNode, 16384>,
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

const MPM_FP_SCALE: f32 = 1000.0;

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
