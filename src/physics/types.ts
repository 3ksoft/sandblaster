export const MAX_PARTICLES = 8192;
export const MAX_CONSTRAINTS = 8192;
export const MAX_OBSTACLES = 1024;
export const MAX_QUERIES = 128;
export const MPM_MAX_PARTICLES = 30000;
export const MPM_GRID_RES = 128;

// --- Unified engine (target architecture) ---
// 1 unit = 1 m², Profile A. Shared Eulerian GridCell grid (water MAC + gas + thermo).
export const UNIFIED_GRID_W = 256;
export const UNIFIED_GRID_H = 512;
export const UNIFIED_CELL_M = 1; // metres per cell
// MPM simulation domain size in world units (square). Must cover the world BOUNDS
// (24×70) so fluid works everywhere; we use the larger dimension. Grid stays
// MPM_GRID_RES² cells, so enlarging the domain only coarsens dx (no buffer change).
export const MPM_DOMAIN = 70;

export const MAX_COLORS = 32;

export const PARTICLE_STRIDE = 10;
export const CONSTRAINT_STRIDE = 14;

export const CMD = {
    ADD_PARTICLE: 1,
    MOVE_PARTICLE: 2,
    SET_CONSTRAINT: 3,
    REM_PARTICLE: 4,
    REM_CONSTRAINT: 5,
    SET_OBSTACLE: 6,
    APPLY_IMPULSE: 7,
    SPAWN_MPM: 8,
    UPDATE_ANCHOR: 9,
};

export interface SimulationParams {
    dt: number;
    substeps: number;
    gravity: Float32Array;
    worldBounds: Float32Array;
    constraintIterations: number;
    collisionIterations: number;
    isPaused: boolean;
    phase?: number;
    mpmDamping?: number;
    globalDamping?: number;
    enableParticleCollisions?: boolean;
    enableEdgeCollisions?: boolean;
}

export interface QueryResult {
    count: number;
    hitType: number;
    hitIdx: number;
    distance: number;
    hitPos: Float32Array;
    hitNormal: Float32Array;
    hits: number[];
}
