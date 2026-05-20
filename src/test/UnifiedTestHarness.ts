import { UnifiedSim } from '@/core/UnifiedSim';
import { UNIFIED_GRID_W, UNIFIED_GRID_H } from '@/physics/types';
import { SIZEOF_GridCell } from '@/physics/Codec_Unified';
import type { FixtureResult } from './TestHarness';

const CELLS = UNIFIED_GRID_W * UNIFIED_GRID_H;
const GRID_BYTES = CELLS * SIZEOF_GridCell;

export interface UnifiedFixture {
    name: string;
    // If set, run sim.step() this many times (full solver). Otherwise a single foundation dispatch.
    frames?: number;
    // Write the initial GridCell buffer (CELLS × 64 bytes) using Codec_Unified.serializeGridCell.
    seed: (view: DataView) => void;
    // Inspect the resulting buffer; return an error string or null. Also returns summary metrics.
    verify: (view: DataView) => { message: string | null; summary?: Record<string, number> };
}

export class UnifiedTestHarness {
    constructor(private device: GPUDevice) {}

    async run(fixtures: UnifiedFixture[], onProgress?: (done: number, total: number) => void): Promise<FixtureResult[]> {
        const results: FixtureResult[] = [];
        for (let i = 0; i < fixtures.length; i++) {
            const fx = fixtures[i]!;
            const t0 = performance.now();
            let res: FixtureResult;
            try {
                const sim = new UnifiedSim(this.device);
                await sim.init();

                // Seed gridA via the generated codec.
                const seedBuf = new ArrayBuffer(GRID_BYTES);
                fx.seed(new DataView(seedBuf));
                this.device.queue.writeBuffer(sim.gridA, 0, seedBuf);

                // Stepped solver fixture vs single foundation dispatch. step() keeps the
                // authoritative state in gridA; foundation writes gridB.
                let readBuf: GPUBuffer;
                if (fx.frames && fx.frames > 0) {
                    for (let f = 0; f < fx.frames; f++) sim.step();
                    readBuf = sim.gridA;
                } else {
                    sim.runFoundationTest();
                    readBuf = sim.gridB;
                }

                const staging = this.device.createBuffer({ size: GRID_BYTES, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
                const enc = this.device.createCommandEncoder();
                enc.copyBufferToBuffer(readBuf, 0, staging, 0, GRID_BYTES);
                this.device.queue.submit([enc.finish()]);
                await this.device.queue.onSubmittedWorkDone();
                await staging.mapAsync(GPUMapMode.READ);
                const outView = new DataView(staging.getMappedRange().slice(0));
                staging.unmap();
                staging.destroy();

                const { message, summary } = fx.verify(outView);
                res = { name: fx.name, passed: message === null, message: message ?? undefined, durationMs: performance.now() - t0, summary: summary ?? {}, samples: [] };
            } catch (e) {
                res = { name: fx.name, passed: false, message: `threw: ${e}`, durationMs: performance.now() - t0, summary: {}, samples: [] };
            }
            results.push(res);
            onProgress?.(i + 1, fixtures.length);
        }
        return results;
    }
}
