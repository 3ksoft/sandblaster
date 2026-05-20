import { WaterSim, WATER_GRID_W, WATER_GRID_H, WATER_CELL_FLOATS } from '@/core/WaterSim';
import type { FrameMetrics, FixtureResult } from './TestHarness';

// Cell float offsets (water Cell struct): u, v, pressure, density, solid, div, _pad1, _pad2
export const W_DENSITY = 3;
export const W_SOLID = 4;

export interface FluidFixture {
    name: string;
    frames: number;
    // Seed the grid (return the Float32Array you wrote so the harness knows the initial state).
    setup: (grid: Float32Array) => void;
    collect: (grid: Float32Array, frame: number) => Omit<FrameMetrics, 'frame'>;
    assert?: (samples: FrameMetrics[]) => string | null;
}

const CELLS = WATER_GRID_W * WATER_GRID_H;
const GRID_BYTES = CELLS * WATER_CELL_FLOATS * 4;

const IDENTITY_VP = new Float32Array([
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
]);

export class FluidTestHarness {
    constructor(private device: GPUDevice) {}

    async run(fixtures: FluidFixture[], onProgress?: (done: number, total: number) => void): Promise<FixtureResult[]> {
        const results: FixtureResult[] = [];
        for (let i = 0; i < fixtures.length; i++) {
            results.push(await this.runOne(fixtures[i]!));
            onProgress?.(i + 1, fixtures.length);
        }
        return results;
    }

    private async readGrid(sim: WaterSim, staging: GPUBuffer): Promise<Float32Array> {
        const enc = this.device.createCommandEncoder();
        enc.copyBufferToBuffer(sim.gridA, 0, staging, 0, GRID_BYTES);
        this.device.queue.submit([enc.finish()]);
        await this.device.queue.onSubmittedWorkDone();
        await staging.mapAsync(GPUMapMode.READ);
        const out = new Float32Array(staging.getMappedRange().slice(0));
        staging.unmap();
        return out;
    }

    private async runOne(fixture: FluidFixture): Promise<FixtureResult> {
        const sim = new WaterSim(this.device);
        // Default 1x1 transparent terrain texture → all-air interior; voxelize forces the
        // outer ring solid → closed box. format/vpBuffer only matter for the render pipeline
        // (never invoked here).
        const vpBuffer = this.device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        await sim.init('bgra8unorm', vpBuffer);

        // Seed initial grid.
        const seed = new Float32Array(CELLS * WATER_CELL_FLOATS);
        fixture.setup(seed);
        this.device.queue.writeBuffer(sim.gridA, 0, seed.buffer);
        this.device.queue.writeBuffer(sim.gridB, 0, seed.buffer);

        const staging = this.device.createBuffer({ size: GRID_BYTES, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });

        // Baseline summary from the seeded state.
        const seededStats = fixture.collect(seed, -1);
        const summary: Record<string, number> = { ...seededStats };

        const samples: FrameMetrics[] = [];
        const t0 = performance.now();

        for (let f = 0; f < fixture.frames; f++) {
            sim.step(IDENTITY_VP);
            const grid = await this.readGrid(sim, staging);
            samples.push({ frame: f, ...fixture.collect(grid, f) });
        }

        const durationMs = performance.now() - t0;
        const message = fixture.assert?.(samples) ?? null;

        staging.destroy();
        vpBuffer.destroy();

        return {
            name: fixture.name,
            passed: message === null,
            message: message ?? undefined,
            durationMs,
            summary,
            samples,
        };
    }
}
