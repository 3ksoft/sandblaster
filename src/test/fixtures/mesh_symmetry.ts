import type { Fixture } from '../TestHarness';
import { createGridMesh } from '../helpers';
import type { Physics } from '@/physics/Physics';

// Symmetric mesh centered at origin, gravity on.
// Angular momentum L = Σ (r × v) should stay 0 — symmetry cannot spontaneously break.
// This directly targets the "glass cup always spins left" bug.

let pIndices: number[] = [];

function angularMomentum(physics: Physics, indices: number[]): number {
    let comX = 0, comY = 0;
    for (const i of indices) { const p = physics.getParticle(i); comX += p.pos[0]!; comY += p.pos[1]!; }
    comX /= indices.length; comY /= indices.length;

    let L = 0;
    for (const i of indices) {
        const p = physics.getParticle(i);
        const rx = p.pos[0]! - comX;
        const ry = p.pos[1]! - comY;
        const vx = p.pos[0]! - p.prevPos[0]!;
        const vy = p.pos[1]! - p.prevPos[1]!;
        L += rx * vy - ry * vx;
    }
    return L;
}

export const meshSymmetry: Fixture = {
    name: 'mesh_symmetry — angular momentum stays zero under gravity',
    frames: 120,
    gravity: [0, -9.81],
    params: { collisionIterations: 0 },

    setup(physics) {
        // Even grid centered exactly at origin — maximally symmetric
        const mesh = createGridMesh(physics, 0, 0, 4, 4, 0.15, 1.0, 0.5, 0.05, 1e-4);
        pIndices = mesh.pIndices;
    },

    collect(physics) {
        return { angMomentum: angularMomentum(physics, pIndices) };
    },

    assert(samples) {
        const maxL = Math.max(...samples.map(s => Math.abs(s.angMomentum!)));
        if (maxL > 1e-4)
            return `Angular momentum reached ${maxL.toExponential(2)} — symmetry broken (phantom torque)`;
        return null;
    },
};
