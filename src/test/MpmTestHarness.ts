import { Physics } from '@/physics/Physics';
import { BOUNDS } from '@/core/constants';
import { SIM_PARAMS } from '@/core/SimParams';
import type { FrameMetrics, FixtureResult } from './TestHarness';

const MPM_OFFSET = 458752;     // byte offset of mpm_particles inside physicsDataBuffer
const MPM_STRIDE = 80;         // SIZEOF_MpmParticle
const FLOATS = MPM_STRIDE / 4; // 20 floats per particle

// Float offsets within an MpmParticle (matching auto-generated gpu.md layout exactly)
const O_POSX = 8;   // pos is at offset 32 bytes = float index 8
const O_POSY = 9;
const O_VELX = 10;  // vel is at offset 40 bytes = float index 10
const O_VELY = 11;
const O_MASS = 16;  // mass is at offset 64 bytes = float index 16
const O_J = 12;     // J is at offset 48 bytes = float index 12

export interface MpmParticleView {
    x: number; y: number; vx: number; vy: number; mass: number; j: number;
}

export interface MpmFixture {
    name: string;
    frames: number;
    gravity?: [number, number];
    params?: Record<string, any>;
    setup: (physics: Physics) => void;
    collect: (particles: MpmParticleView[], frame: number) => Omit<FrameMetrics, 'frame'>;
    assert?: (samples: FrameMetrics[]) => string | null;
}

function baseParams(): any {
    return {
        dt: SIM_PARAMS.dt.default,
        substeps: SIM_PARAMS.substeps.default,
        gravity: new Float32Array([0, -9.81]),
        worldBounds: new Float32Array([-BOUNDS.width / 2, -BOUNDS.height / 2, BOUNDS.width / 2, BOUNDS.height / 2]),
        constraintIterations: SIM_PARAMS.constraintIterations.default,
        collisionIterations: SIM_PARAMS.collisionIterations.default,
        isPaused: false,
        mpmDamping: SIM_PARAMS.mpmDamping.default,
        globalDamping: SIM_PARAMS.globalDamping.default,
        enableParticleCollisions: false,
        enableEdgeCollisions: false,
    };
}

export class MpmTestHarness {
    constructor(private device: GPUDevice) {}

    async run(fixtures: MpmFixture[], onProgress?: (done: number, total: number) => void): Promise<FixtureResult[]> {
        console.log(`[MPM] run() with ${fixtures.length} fixtures`);
        const results: FixtureResult[] = [];
        for (let i = 0; i < fixtures.length; i++) {
            const fx = fixtures[i]!;
            try {
                console.log(`[MPM] → running "${fx.name}"`);
                const r = await this.runOne(fx);
                console.log(`[MPM] ✓ "${fx.name}" done in ${r.durationMs.toFixed(0)}ms — ${r.passed ? 'PASS' : 'FAIL: ' + r.message}`);
                results.push(r);
            } catch (e) {
                console.error(`[MPM] ✗ "${fx.name}" threw:`, e);
                results.push({ name: fx.name, passed: false, message: `threw: ${e}`, durationMs: 0, summary: {}, samples: [] });
            }
            onProgress?.(i + 1, fixtures.length);
        }
        console.log(`[MPM] run() complete (${results.length} results)`);
        return results;
    }

    private async readMpm(physics: Physics, staging: GPUBuffer, count: number): Promise<MpmParticleView[]> {
        const enc = this.device.createCommandEncoder();
        enc.copyBufferToBuffer(physics.physicsDataBuffer, MPM_OFFSET, staging, 0, count * MPM_STRIDE);
        this.device.queue.submit([enc.finish()]);
        await this.device.queue.onSubmittedWorkDone();
        await staging.mapAsync(GPUMapMode.READ);
        const f32 = new Float32Array(staging.getMappedRange().slice(0));
        staging.unmap();
        const out: MpmParticleView[] = [];
        for (let i = 0; i < count; i++) {
            const o = i * FLOATS;
            out.push({
                x: f32[o + O_POSX]!, y: f32[o + O_POSY]!,
                vx: f32[o + O_VELX]!, vy: f32[o + O_VELY]!,
                mass: f32[o + O_MASS]!, j: f32[o + O_J]!,
            });
        }
        return out;
    }

    private async debugSolid(physics: Physics) {
        const GRID = 128;
        const SOLID_OFFSET = 458752 + 30000 * 80 + GRID * GRID * 12; // after xpbd_forces + mpm_particles + mpm_grid
        const bytes = GRID * GRID * 4;
        const stg = this.device.createBuffer({ size: bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        const enc = this.device.createCommandEncoder();
        enc.copyBufferToBuffer(physics.physicsDataBuffer, SOLID_OFFSET, stg, 0, bytes);
        this.device.queue.submit([enc.finish()]);
        await this.device.queue.onSubmittedWorkDone();
        await stg.mapAsync(GPUMapMode.READ);
        const f32 = new Float32Array(stg.getMappedRange().slice(0));
        stg.unmap(); stg.destroy();
        let solid = 0, minR = 1e9, maxR = -1, minC = 1e9, maxC = -1;
        for (let i = 0; i < f32.length; i++) {
            if (f32[i]! < 0.5) { solid++; const r = Math.floor(i / GRID), c = i % GRID; minR = Math.min(minR, r); maxR = Math.max(maxR, r); minC = Math.min(minC, c); maxC = Math.max(maxC, c); }
        }
        console.log(`DIAG mpm_solid: ${solid} solid cells, rows[${minR}..${maxR}] cols[${minC}..${maxC}]`);
    }

    private async runOne(fixture: MpmFixture): Promise<FixtureResult> {
        console.log(`[MPM]   init Physics…`);
        const physics = new Physics(this.device);
        await physics.init();
        console.log(`[MPM]   Physics ready, running setup…`);

        fixture.setup(physics);
        const count = physics.numMpmParticles;
        console.log(`[MPM]   spawned ${count} particles, ${fixture.frames} frames`);
        if (count === 0) {
            return { name: fixture.name, passed: false, message: 'setup spawned 0 particles', durationMs: 0, summary: { particles: 0 }, samples: [] };
        }
        const staging = this.device.createBuffer({ size: Math.max(MPM_STRIDE, count * MPM_STRIDE), usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });

        const summary: Record<string, number> = { particles: count };
        const params = baseParams();
        if (fixture.gravity) params.gravity = new Float32Array(fixture.gravity);
        if (fixture.params) Object.assign(params, fixture.params);
        const samples: FrameMetrics[] = [];
        const t0 = performance.now();

        for (let f = 0; f < fixture.frames; f++) {
            physics.step(params);
            const parts = await this.readMpm(physics, staging, count);
            samples.push({ frame: f, ...fixture.collect(parts, f) });
            if (f === 1) await this.debugSolid(physics);
        }

        const durationMs = performance.now() - t0;
        const message = fixture.assert?.(samples) ?? null;
        staging.destroy();

        return { name: fixture.name, passed: message === null, message: message ?? undefined, durationMs, summary, samples };
    }
}
