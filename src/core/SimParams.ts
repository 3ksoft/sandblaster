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
    terrainResolution:        { type: 'enum', default: '512x1024', options: ['128x256', '256x512', '512x1024'] as const, label: 'Rozdzielczość', category: 'terrain' },
    H_TARGET:                 { type: 'number', default: 30,     min: 15,    max: 60,   step: 1,     label: 'Gęstość (H_TARGET)',      category: 'terrain' },
    SIMPLIFY_TOLERANCE:       { type: 'number', default: 2,    min: 0.0,   max: 10.0, step: 0.5,   label: 'Uproszczenie krawędzi',    category: 'terrain' },
    MIN_AREA_THRESHOLD:       { type: 'number', default: 100,    min: 20,    max: 500,  step: 10,    label: 'Min powierzchnia wysp',   category: 'terrain' },

    // Physics Category (Global & XPBD)
    dt:                       { type: 'number', default: 0.016666667, min: 0.001, max: 0.1,  step: 0.001, label: 'Krok czasowy (dt)',       category: 'physics' },
    gravityY:                 { type: 'number', default: -9.81,  min: -25,   max: 0,    step: 0.5,   label: 'Grawitacja Y',           category: 'physics' },
    substeps:                 { type: 'number', default: 8,      min: 1,     max: 16,   step: 1,     label: 'Substepy',               category: 'physics' },
    constraintIterations:     { type: 'number', default: 6,      min: 1,     max: 16,   step: 1,     label: 'Iteracje więzów',         category: 'physics' },
    collisionIterations:      { type: 'number', default: 4,      min: 1,     max: 8,    step: 1,     label: 'Iteracje kolizji',        category: 'physics' },
    globalDamping:            { type: 'number', default: 0.995,  min: 0.9,   max: 1.0,  step: 0.001, label: 'XPBD: Tłumienie prędkości', category: 'physics' },

    // MPM Fluid Category
    mpmDamping:               { type: 'number', default: 0.99995, min: 0.95,  max: 1.0,  step: 0.00005, label: 'MPM: Tłumienie (lepkość)', category: 'water' },
    mpmBulkModulus:           { type: 'number', default: 800.0,  min: 100,   max: 2000, step: 50,     label: 'MPM: Moduł ściśliwości', category: 'water' },
    mpmGamma:                 { type: 'number', default: 7.0,    min: 1.0,   max: 10.0, step: 0.5,    label: 'MPM: Wykładnik gamma',   category: 'water' },
    mpmDrag:                  { type: 'number', default: 250.0,  min: 0,     max: 1000, step: 10,     label: 'MPM: Współczynnik oporu',category: 'water' },
    buoyancyMethane:          { type: 'number', default: 15.0,   min: 0,     max: 100,  step: 1,      label: 'MPM: Wypór metanu',      category: 'water' },
    buoyancyFlame:            { type: 'number', default: 38.0,   min: 0,     max: 100,  step: 1,      label: 'MPM: Wypór płomienia',    category: 'water' },
    flameExpansion:           { type: 'number', default: 180.0,  min: 0,     max: 500,  step: 10,     label: 'MPM: Ciśnienie płomienia', category: 'water' },
    flameBurnout:             { type: 'number', default: 0.08,   min: 0.01,  max: 0.5,  step: 0.01,   label: 'MPM: Próg dymu',         category: 'water' },

    // Debug Category
    terrainOpacity:           { type: 'number', default: 0.5,    min: 0.0,   max: 1.0,  step: 0.1,   label: 'Przezroczystość terenu',   category: 'debug' },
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
