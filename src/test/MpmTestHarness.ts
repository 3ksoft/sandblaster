import { Physics } from '@/physics/Physics';
import { PHYSICS_CONFIG, BOUNDS } from '@/core/constants';
import type { FrameMetrics, FixtureResult } from './TestHarness';

const MPM_OFFSET = 458752;     // byte offset of mpm_particles inside physicsDataBuffer
const MPM_STRIDE = 80;         // SIZEOF_MpmParticle
const FLOATS = MPM_STRIDE / 4; // 20 floats per particle

// Float offsets within an MpmParticle (schema: pos, vel, C0, C1, F0, F1, mass, volume, type_mat, J, ...)
const O_POSX = 0, O_POSY = 1, O_VELX = 2, O_VELY = 3, O_MASS = 12, O_J = 15;

export interface MpmParticleView {
    x: number; y: number; vx: number; vy: number; mass: number; j: number;
}

export interface MpmFixture {
    name: string;
    frames: number;
    setup: (physics: Physics) => void;
    collect: (particles: MpmParticleView[], frame: number) => Omit<FrameMetrics, 'frame'>;
    assert?: (samples: FrameMetrics[]) => string | null;
}

function baseParams(): any {
    return {
        dt: PHYSICS_CONFIG.DT,
        substeps: PHYSICS_CONFIG.SUBSTEPS,
        gravity: new Float32Array([0, -9.81]),
        worldBounds: new Float32Array([-BOUNDS.width / 2, -BOUNDS.height / 2, BOUNDS.width / 2, BOUNDS.height / 2]),
        constraintIterations: PHYSICS_CONFIG.CONSTRAINT_ITERATIONS,
        collisionIterations: PHYSICS_CONFIG.COLLISION_ITERATIONS,
        isPaused: false,
        mpmDamping: 0.99995,
        globalDamping: PHYSICS_CONFIG.GLOBAL_DAMPING,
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
        const samples: FrameMetrics[] = [];
        const t0 = performance.now();

        for (let f = 0; f < fixture.frames; f++) {
            physics.step(params);
            const parts = await this.readMpm(physics, staging, count);
            samples.push({ frame: f, ...fixture.collect(parts, f) });
        }

        const durationMs = performance.now() - t0;
        const message = fixture.assert?.(samples) ?? null;
        staging.destroy();

        return { name: fixture.name, passed: message === null, message: message ?? undefined, durationMs, summary, samples };
    }
}
