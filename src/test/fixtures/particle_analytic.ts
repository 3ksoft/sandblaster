import type { Fixture } from '../TestHarness';
import { PHYSICS_CONFIG } from '@/core/constants';

// Compares GPU Verlet integration against a JS reference simulation of the same algorithm.
// Both use the same subDt, gravity, and 0.995 per-substep velocity damping.
// Mismatch > 1e-4 means the GPU is doing something different from the intended integration.

const G = -9.81;
const SUB_DT = PHYSICS_CONFIG.DT / PHYSICS_CONFIG.SUBSTEPS;
const DAMPING = 0.995;
const Y0 = 0;

function jsVerlet(totalSubsteps: number): number {
    let pos = Y0, prevPos = Y0;
    for (let s = 0; s < totalSubsteps; s++) {
        const vel = (pos - prevPos) * DAMPING;
        prevPos = pos;
        pos = pos + vel + G * SUB_DT * SUB_DT;
    }
    return pos;
}

let pIdx = 0;

export const particleAnalytic: Fixture = {
    name: 'particle_analytic — GPU Verlet matches JS reference within 1e-4',
    frames: 60,
    gravity: [0, G],
    params: { collisionIterations: 0, constraintIterations: 0 },

    setup(physics) {
        const [i] = physics.allocateParticles(1);
        pIdx = i!;
        const pos = new Float32Array([0, Y0]);
        physics.setParticle(pIdx, pos, new Float32Array([0, Y0]), 1.0, 0, 0.05, 2, 0);
    },

    collect(physics, frame) {
        const p = physics.getParticle(pIdx);
        const y_gpu = p.pos[1]!;
        const totalSubsteps = (frame + 1) * PHYSICS_CONFIG.SUBSTEPS;
        const y_ref = jsVerlet(totalSubsteps);
        return { y_gpu, y_ref, absErr: Math.abs(y_gpu - y_ref) };
    },

    assert(samples) {
        const maxErr = Math.max(...samples.map(s => s.absErr!));
        if (maxErr > 1e-4)
            return `Max absolute error ${maxErr.toExponential(3)} vs JS reference — GPU integration diverged`;
        return null;
    },
};
