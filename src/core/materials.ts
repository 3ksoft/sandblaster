// Material presets applied to imported meshes (per-particle physics tuning).
//
// `mass` here is per-particle, NOT total mass — denser triangulations end up
// heavier. Acceptable as long as imported assets keep similar particle density.
//
// Active in shader today: compliance (XPBD distance constraint stiffness),
// mass / friction / radius (per particle). `fluid` is a marker — those regions
// should be spawned as MPM particles instead, not run through the XPBD path.

export type MaterialName =
    | 'metal'
    | 'glass'
    | 'wood'
    | 'plastic'
    | 'rubber'
    | 'fabric'
    | 'food'
    | 'fluid';

export interface MaterialPreset {
    compliance: number;
    mass: number;
    friction: number;
    radius: number;
    appearance: number;
    /** GPU-side break threshold in metres of constraint violation. 0 = unbreakable. */
    breakThreshold?: number;
}

export const MATERIAL_PRESETS: Record<MaterialName, MaterialPreset> = {
    metal:   { compliance: 1e-7, mass: 1.0,  friction: 0.4, radius: 0.05, appearance: 4 },
    glass:   { compliance: 1e-7, mass: 0.6,  friction: 0.2, radius: 0.05, appearance: 1, breakThreshold: 0.015 },
    wood:    { compliance: 1e-6, mass: 0.5,  friction: 0.6, radius: 0.05, appearance: 3 },
    plastic: { compliance: 5e-6, mass: 0.3,  friction: 0.4, radius: 0.05, appearance: 2 },
    rubber:  { compliance: 1e-3, mass: 0.4,  friction: 0.9, radius: 0.05, appearance: 5 },
    fabric:  { compliance: 5e-3, mass: 0.15, friction: 0.5, radius: 0.04, appearance: 2 },
    food:    { compliance: 1e-2, mass: 0.2,  friction: 0.7, radius: 0.05, appearance: 2 },
    // 'fluid' falls through to plastic-like behavior for the XPBD importer;
    // the eventual fluid path is MPM, not constraint-based.
    fluid:   { compliance: 5e-6, mass: 0.3,  friction: 0.4, radius: 0.05, appearance: 2 },
};

export const MATERIAL_NAMES: MaterialName[] = Object.keys(MATERIAL_PRESETS) as MaterialName[];
