// SINGLE SOURCE OF TRUTH for tunable runtime parameters.
// Default lives here only — engine inits live values from `default`, serializes them into
// the SimulationParams uniform (so shaders read them, no WGSL `const` defaults), and
// DevTools generates its sliders dynamically from this metadata.
export interface ParamMeta {
    type: 'number' | 'boolean' | 'enum';
    default: number | boolean | string;
    min?: number;
    max?: number;
    step?: number;
    options?: readonly string[];
    label: string;
    category: 'terrain' | 'physics' | 'water' | 'debug';
}

export const SIM_PARAMS = {
    // Terrain Category
    terrainResolution:        { type: 'enum', default: '512x2048', options: ['128x512', '256x1024', '512x2048'] as const, label: 'Rozdzielczość', category: 'terrain' },
    H_TARGET:                 { type: 'number', default: 35,     min: 15,    max: 60,   step: 1,     label: 'Gęstość (H_TARGET)',      category: 'terrain' },
    SIMPLIFY_TOLERANCE:       { type: 'number', default: 4.5,    min: 1.0,   max: 10.0, step: 0.5,   label: 'Uproszczenie krawędzi',    category: 'terrain' },
    MIN_AREA_THRESHOLD:       { type: 'number', default: 100,    min: 20,    max: 500,  step: 10,    label: 'Min powierzchnia wysp',   category: 'terrain' },

    // Physics Category (Global & XPBD)
    gravityY:                 { type: 'number', default: -9.81,  min: -25,   max: 0,    step: 0.5,   label: 'Grawitacja Y',           category: 'physics' },
    substeps:                 { type: 'number', default: 8,      min: 1,     max: 16,   step: 1,     label: 'Substepy',               category: 'physics' },
    constraintIterations:     { type: 'number', default: 6,      min: 1,     max: 16,   step: 1,     label: 'Iteracje więzów',         category: 'physics' },
    collisionIterations:      { type: 'number', default: 4,      min: 1,     max: 8,    step: 1,     label: 'Iteracje kolizji',        category: 'physics' },
    globalDamping:            { type: 'number', default: 0.995,  min: 0.9,   max: 1.0,  step: 0.001, label: 'XPBD: Tłumienie prędkości', category: 'physics' },

    // MPM Fluid Category
    mpmDamping:               { type: 'number', default: 0.99995, min: 0.95,  max: 1.0,  step: 0.00005, label: 'MPM: Tłumienie (lepkość)', category: 'water' },
    mpmBulkModulus:           { type: 'number', default: 800.0,  min: 100,   max: 2000, step: 50,     label: 'MPM: Moduł ściśliwości', category: 'water' },
    mpmGamma:                 { type: 'number', default: 7.0,    min: 1.0,   max: 10.0, step: 0.5,    label: 'MPM: Wykładnik gamma',   category: 'water' },

    // Debug Category
    terrainOpacity:           { type: 'number', default: 1.0,    min: 0.0,   max: 1.0,  step: 0.1,   label: 'Przezroczystość terenu',   category: 'debug' },
    showVelocities:           { type: 'boolean', default: false, label: 'Rysuj wektory prędkości', category: 'debug' },
    enableParticleCollisions: { type: 'boolean', default: false, label: 'Kolizje cząstka-cząstka', category: 'debug' },
    enableEdgeCollisions:     { type: 'boolean', default: true, label: 'Kolizje SDF Terenu (XPBD)', category: 'debug' },
} as const satisfies Record<string, ParamMeta>;

export type ParamKey = keyof typeof SIM_PARAMS;
export type ParamValues = { [K in ParamKey]: typeof SIM_PARAMS[K]['default'] };

export function defaultParamValues(): ParamValues {
    return Object.fromEntries(
        Object.entries(SIM_PARAMS).map(([k, meta]) => [k, meta.default]),
    ) as ParamValues;
}
