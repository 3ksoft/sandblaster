import type { UnifiedSimulationParams } from '@/physics/Schema_Unified';

// SINGLE SOURCE OF TRUTH for tunable runtime parameters.
// Default lives here only — engine inits live values from `default`, serializes them into
// the UnifiedSimulationParams uniform (so shaders read them, no WGSL `const` defaults), and
// DevTools generates its sliders from this metadata. Grows per system (F1 water, F2 gas, F3 thermo).
export interface ParamMeta {
    default: number;
    min: number;
    max: number;
    step: number;
    label: string;
    category: 'physics' | 'water' | 'gas' | 'thermo';
}

export const SIM_PARAMS = {
    gravityY:                 { default: -9.81,  min: -25,   max: 0,    step: 0.5,   label: 'Grawitacja Y',           category: 'physics' },
    globalDamping:            { default: 0.995,  min: 0.9,   max: 1.0,  step: 0.001, label: 'Tłumienie globalne',     category: 'physics' },
    waterDensityDissipation:  { default: 1.0,    min: 0.9,   max: 1.0,  step: 0.001, label: 'Woda: tłumienie gęstości',  category: 'water' },
    waterVelocityDissipation: { default: 0.995,  min: 0.9,   max: 1.0,  step: 0.001, label: 'Woda: tłumienie prędkości', category: 'water' },
    waterThreshold:           { default: 0.02,   min: 0.005, max: 0.2,  step: 0.005, label: 'Woda: próg free-surface',   category: 'water' },
    waterRenderThreshold:     { default: 0.004,  min: 0.001, max: 0.1,  step: 0.001, label: 'Woda: próg renderu',        category: 'water' },
    waterVaporThreshold:      { default: 0.006,  min: 0.0,   max: 0.05, step: 0.001, label: 'Woda: próg pary',           category: 'water' },
    waterBrushStrength:       { default: 60,     min: 5,     max: 200,  step: 5,     label: 'Woda: siła pędzla',         category: 'water' },
} as const satisfies Record<string, ParamMeta>;

export type ParamKey = keyof typeof SIM_PARAMS;
export type ParamValues = Record<ParamKey, number>;

export function defaultParamValues(): ParamValues {
    const out = {} as ParamValues;
    for (const k of Object.keys(SIM_PARAMS) as ParamKey[]) out[k] = SIM_PARAMS[k].default;
    return out;
}

// Engine-managed (non-tunable) state needed to assemble the full uniform.
export interface EngineState {
    dt: number;
    substeps: number;
    worldBounds: [number, number, number, number];
    brush: { x: number; y: number; radius: number; active: number };
}

// Tunable values + engine state → complete UnifiedSimulationParams. Fields belonging to
// systems not yet online (mpm/constraints/queries/thermo) default to 0 and get filled as
// those systems migrate onto the unified engine.
export function buildSimParams(v: ParamValues, e: EngineState): UnifiedSimulationParams {
    return {
        dt: e.dt,
        substeps: e.substeps,
        gravity: [0, v.gravityY],
        worldBounds: e.worldBounds,
        collisionIterations: 0,
        numObstacles: 0,
        isPaused: 0,
        phase: 0,
        numCommands: 0,
        domainOffset: [0, 0],
        numQueries: 0,
        mpm_dx: 0, mpm_invDx: 0, mpm_gridRes: 0, mpm_numParticles: 0,
        eraseActive: 0, eraseRadiusSq: 0, erasePos: [0, 0], mpm_damping: 1,
        numConstraints: 0,
        globalDamping: v.globalDamping,
        enableParticleCollisions: 0, enableEdgeCollisions: 0,
        ambientTemp: 293.15, ignitionTemp: 853.15, reactionRate: 0, heatRelease: 0,
        evaporationRate: 0, condensationRate: 0,
        waterDensityDissipation: v.waterDensityDissipation,
        waterVelocityDissipation: v.waterVelocityDissipation,
        waterThreshold: v.waterThreshold,
        waterRenderThreshold: v.waterRenderThreshold,
        waterVaporThreshold: v.waterVaporThreshold,
        waterBrushStrength: v.waterBrushStrength,
        waterBrushPos: [e.brush.x, e.brush.y],
        waterBrushRadius: e.brush.radius,
        waterBrushActive: e.brush.active,
    };
}
