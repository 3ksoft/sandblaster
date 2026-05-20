import { WATER_GRID_W, WATER_GRID_H, WATER_CELL_FLOATS } from '@/core/WaterSim';
import { W_DENSITY, type FluidFixture } from '../FluidTestHarness';

const STRIDE = WATER_CELL_FLOATS;

function metrics(grid: Float32Array) {
    let totalMass = 0;
    let maxDensity = 0;
    let wetCells = 0;
    let massY = 0; // mass-weighted row index
    for (let y = 0; y < WATER_GRID_H; y++) {
        for (let x = 0; x < WATER_GRID_W; x++) {
            const d = grid[(y * WATER_GRID_W + x) * STRIDE + W_DENSITY]!;
            totalMass += d;
            if (d > maxDensity) maxDensity = d;
            if (d > 0.02) wetCells += 1;
            massY += d * y;
        }
    }
    const comY = totalMass > 1e-6 ? massY / totalMass : 0;
    return { totalMass, maxDensity, wetCells, comY };
}

// Seed a block of water in the upper-middle of the grid and let it fall in a closed box.
// In a perfectly mass-conserving sim totalMass stays constant (water just relocates to the
// floor). The decay curve of totalMass is the direct measure of advection mass loss.
export const waterMassConservation: FluidFixture = {
    name: 'water: mass conservation (falling block, closed box)',
    frames: 180,
    setup: (grid: Float32Array) => {
        const x0 = 48, x1 = 80;        // 32 wide
        const y0 = 300, y1 = 420;      // 120 tall, upper region
        for (let y = y0; y < y1; y++) {
            for (let x = x0; x < x1; x++) {
                grid[(y * WATER_GRID_W + x) * STRIDE + W_DENSITY] = 1.0;
            }
        }
    },
    collect: (grid: Float32Array) => metrics(grid),
    assert: (samples) => {
        const first = samples[0]!.totalMass;
        const last = samples[samples.length - 1]!.totalMass;
        if (first < 1e-3) return 'seed produced no mass';
        const frac = last / first;
        // Lenient gate — the point is the curve, but flag catastrophic loss.
        if (frac < 0.5) return `lost ${((1 - frac) * 100).toFixed(0)}% of mass over ${samples.length} frames (${first.toFixed(0)} → ${last.toFixed(0)})`;
        return null;
    },
};
