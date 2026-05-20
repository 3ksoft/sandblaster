import { UNIFIED_GRID_W, UNIFIED_GRID_H } from '@/physics/types';
import { SIZEOF_GridCell, serializeGridCell, deserializeGridCell } from '@/physics/Codec_Unified';
import type { UnifiedFixture } from '../UnifiedTestHarness';

const CELLS = UNIFIED_GRID_W * UNIFIED_GRID_H;

// F0 foundation: confirm the WGSL GridCell layout matches the generated CPU codec.
// Seed each cell with known water_density + solid; the kernel writes gas_u = 2*water_density
// and gas_v = solid + 1. We read back and check those fields. If the WGSL struct and
// Codec_Unified disagreed on any offset, the values would land in the wrong fields and fail —
// exactly the offset-drift class the unified architecture exists to eliminate.
export const unifiedFoundation: UnifiedFixture = {
    name: 'unified: GridCell layout round-trip (WGSL == codec)',
    seed: (view) => {
        for (let i = 0; i < CELLS; i++) {
            const wd = (i % 1000) * 0.001 + 0.05;
            const solid = (i % 2 === 0) ? 1.0 : 0.0;
            // Full zeroed cell with the two seeded fields; codec writes alphabetical layout.
            serializeGridCell({
                _pad: 0, ch4: 0, co2: 0, div: 0,
                gas_density: 0, gas_pressure: 0, gas_u: 0, gas_v: 0,
                h2o_gas: 0, o2: 0, solid, temperature: 0,
                water_density: wd, water_pressure: 0, water_u: 0, water_v: 0,
            } as any, view, i * SIZEOF_GridCell);
        }
    },
    verify: (view) => {
        let mismatches = 0;
        let checked = 0;
        // Check a spread of cells (every 131st) plus first/last — fast but representative.
        const idxs: number[] = [0, CELLS - 1];
        for (let i = 0; i < CELLS; i += 131) idxs.push(i);
        for (const i of idxs) {
            const c = deserializeGridCell(view, i * SIZEOF_GridCell) as any;
            const wd = (i % 1000) * 0.001 + 0.05;
            const solid = (i % 2 === 0) ? 1.0 : 0.0;
            checked++;
            if (Math.abs(c.gas_u - wd * 2.0) > 1e-5) { mismatches++; continue; }
            if (Math.abs(c.gas_v - (solid + 1.0)) > 1e-5) { mismatches++; }
        }
        const message = mismatches === 0
            ? null
            : `${mismatches}/${checked} cells had wrong field values — WGSL GridCell layout ≠ codec`;
        return { message, summary: { cellsChecked: checked, mismatches } };
    },
};

// F1: water MAC mass conservation. Seed a block of water in the interior, run the solver,
// confirm it falls/pools without vanishing or exploding. The grid is a closed box (voxelize
// makes the outer ring solid), so total water_density should largely persist (Eulerian
// advection still diffuses some at the surface — accepted, gate is lenient).
export const unifiedWaterMass: UnifiedFixture = {
    name: 'unified: water MAC mass conservation (falling block)',
    frames: 90,
    seed: (view) => {
        const blank = {
            _pad: 0, ch4: 0, co2: 0, div: 0,
            gas_density: 0, gas_pressure: 0, gas_u: 0, gas_v: 0,
            h2o_gas: 0, o2: 0, solid: 1, temperature: 0,
            water_density: 0, water_pressure: 0, water_u: 0, water_v: 0,
        };
        for (let i = 0; i < CELLS; i++) serializeGridCell(blank as any, view, i * SIZEOF_GridCell);
        // Block in the interior (avoid the solid ring): x∈[100,156), y∈[300,420).
        for (let y = 300; y < 420; y++) {
            for (let x = 100; x < 156; x++) {
                const i = y * UNIFIED_GRID_W + x;
                serializeGridCell({ ...blank, water_density: 1.0 } as any, view, i * SIZEOF_GridCell);
            }
        }
    },
    verify: (view) => {
        let total = 0, maxD = 0;
        let nan = false;
        for (let i = 0; i < CELLS; i++) {
            const c = deserializeGridCell(view, i * SIZEOF_GridCell) as any;
            const d = c.water_density;
            if (!Number.isFinite(d)) { nan = true; break; }
            total += d;
            if (d > maxD) maxD = d;
        }
        const seeded = 56 * 120; // 6720
        const frac = total / seeded;
        if (nan) return { message: 'NaN in water_density (solver diverged)', summary: {} };
        if (maxD > 1.01) return { message: `density exceeded cap: max=${maxD.toFixed(2)} (explosion)`, summary: { maxD } };
        if (frac < 0.4) return { message: `lost ${((1 - frac) * 100).toFixed(0)}% of mass (${seeded} → ${total.toFixed(0)})`, summary: { seeded, total: Math.round(total), frac } };
        return { message: null, summary: { seeded, total: Math.round(total), pct: Math.round(frac * 100), maxD: +maxD.toFixed(3) } };
    },
};
