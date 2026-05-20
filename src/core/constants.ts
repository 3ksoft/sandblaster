export const BOUNDS = { width: 51.2, height: 102.4 };

export const MATERIALS = {
    STATIC: 1,
    DYNAMIC: 2,
    WOOD: 3,
    METAL: 4,
    RUBBER: 5,
    ROPE: 6,
    WORLD_BORDER: 7
};

export const MATERIAL_COLORS = {
    1: "#444444",
    2: "#00ff88",
    3: "#8b4513",
    4: "#708090",
    5: "#800080",
    6: "#ffffff",
    7: "#2a2a30"
};

// Mapowanie ID wyglądu (appearance) na kolory w shaderze
export const APPEARANCE_LABELS = {
    1: 'Static (Dark Grey)',
    2: 'Dynamic (Emerald)',
    3: 'Wood (Brown)',
    4: 'Metal (Steel)',
    5: 'Rubber (Purple)',
    6: 'Rope (Black)',
    7: 'World Border'
};

/**
 * Collision Layers (8 bits available: 0-7)
 * Objects collide if (A.mask & B.mask) != 0
 */
export const COLLISION_LAYERS = {
    DEFAULT: 0x01,      // Bit 0: Standard solid objects
    PLAYER:  0x02,      // Bit 1: The spider body/legs
    ENVIRONMENT: 0x04,  // Bit 2: Walls and floors
    // ... bits 3-6 free
    SPIDER_SILK: 0x80   // Bit 7: Reserved for your spider webbing
};

export const PHYSICS_CONFIG = {
    DT: 1 / 60,
    SUBSTEPS: 8,
    CONSTRAINT_ITERATIONS: 6, // Iterations of the solver per substep
    COLLISION_ITERATIONS: 4,  // Iterations of collisions per substep
    GRAVITY: [0, -9.81] as [number, number],
    GLOBAL_DAMPING: 0.995,    // Tłumienie prędkości dla stabilności solvera
    ENABLE_PARTICLE_COLLISIONS: false,
    ENABLE_EDGE_COLLISIONS: false, // O(N*C) - pożeracz zasobów, domyślnie wyłączony
};