import { Physics, type SimulationParams } from '@/physics/Physics';
import { BOUNDS } from '@/core/constants';
import { SIM_PARAMS } from '@/core/SimParams';
import { collectWorldStats } from './helpers';

export interface FrameMetrics {
    frame: number;
    [key: string]: number;
}

export interface Fixture {
    name: string;
    frames: number;
    params?: Partial<Omit<SimulationParams, 'gravity' | 'worldBounds'>>;
    gravity?: [number, number];
    setup: (physics: Physics) => void | Promise<void>;
    collect: (physics: Physics, frame: number) => Omit<FrameMetrics, 'frame'>;
    assert?: (samples: FrameMetrics[]) => string | null;
}

export interface FixtureResult {
    name: string;
    passed: boolean;
    message?: string;
    durationMs: number;
    summary: Record<string, number>;
    samples: FrameMetrics[];
}

const BASE_PARAMS: SimulationParams = {
    dt: SIM_PARAMS.dt.default,
    substeps: SIM_PARAMS.substeps.default,
    gravity: new Float32Array([0, -9.81]),
    worldBounds: new Float32Array([-BOUNDS.width / 2, -BOUNDS.height / 2, BOUNDS.width / 2, BOUNDS.height / 2]),
    constraintIterations: SIM_PARAMS.constraintIterations.default,
    collisionIterations: SIM_PARAMS.collisionIterations.default,
    isPaused: false,
    mpmDamping: SIM_PARAMS.mpmDamping.default,
    globalDamping: SIM_PARAMS.globalDamping.default,
    enableParticleCollisions: SIM_PARAMS.enableParticleCollisions.default,
    enableEdgeCollisions: SIM_PARAMS.enableEdgeCollisions.default,
};

async function syncRead(physics: Physics): Promise<void> {
    const size = physics.state.particlesBuffer.byteLength;
    const staging = physics.device.createBuffer({
        size,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    const enc = physics.device.createCommandEncoder();
    enc.copyBufferToBuffer(physics.particleBuffer, 0, staging, 0, size);
    physics.device.queue.submit([enc.finish()]);
    await physics.device.queue.onSubmittedWorkDone();
    await staging.mapAsync(GPUMapMode.READ);
    new Uint8Array(physics.state.particlesBuffer).set(new Uint8Array(staging.getMappedRange()));
    staging.unmap();
    staging.destroy();
}

export class TestHarness {
    constructor(private device: GPUDevice) {}

    async run(fixtures: Fixture[], onProgress?: (done: number, total: number) => void): Promise<FixtureResult[]> {
        const results: FixtureResult[] = [];
        for (let i = 0; i < fixtures.length; i++) {
            results.push(await this.runOne(fixtures[i]!));
            onProgress?.(i + 1, fixtures.length);
        }
        return results;
    }

    private async runOne(fixture: Fixture): Promise<FixtureResult> {
        const physics = new Physics(this.device);
        await physics.init();
        physics.isReadingBack = true;

        await fixture.setup(physics);

        // flush setup commands to GPU before collecting stats
        physics.step({ ...BASE_PARAMS, gravity: new Float32Array([0, 0]), worldBounds: new Float32Array(BASE_PARAMS.worldBounds), isPaused: true });
        await syncRead(physics);
        const summary: Record<string, number> = collectWorldStats(physics) as any;

        const g = fixture.gravity ?? [0, -9.81];
        const params: SimulationParams = {
            ...BASE_PARAMS,
            ...fixture.params,
            gravity: new Float32Array(g),
            worldBounds: new Float32Array(BASE_PARAMS.worldBounds),
        };

        const samples: FrameMetrics[] = [];
        const t0 = performance.now();

        for (let f = 0; f < fixture.frames; f++) {
            physics.step(params);
            await syncRead(physics);
            samples.push({ frame: f, ...fixture.collect(physics, f) });
        }

        const durationMs = performance.now() - t0;
        const message = fixture.assert?.(samples) ?? null;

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
