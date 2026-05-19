import type { Fixture } from '../TestHarness';

// Two particles placed at ±x symmetrically above a flat floor, identical mass and friction.
// Under symmetric initial conditions + symmetric collision: x_A(t) = -x_B(t) for all t.
// Asymmetry in solveCollisions (friction, normal) will break this mirror symmetry.
// This is the most direct test for position-dependent collision bias.

let idxA = 0, idxB = 0;

export const twoParticlesMirror: Fixture = {
    name: 'two_particles_mirror — symmetric pair stays symmetric after floor collision',
    frames: 120,
    gravity: [0, -9.81],

    setup(physics) {
        const [a, b] = physics.allocateParticles(2);
        idxA = a!; idxB = b!;
        const x = 0.3, y = 0.5, r = 0.05;
        physics.setParticle(idxA, new Float32Array([ x, y]), new Float32Array([ x, y]), 1, 0.3, r, 2, 0);
        physics.setParticle(idxB, new Float32Array([-x, y]), new Float32Array([-x, y]), 1, 0.3, r, 2, 0);
        physics.setObstacle(0, new Float32Array([0, -0.5]), 0, 1, new Float32Array([5, 0.2, 0, 0]), 1, 0);
        physics.numObstacles = 1;
    },

    collect(physics) {
        const pA = physics.getParticle(idxA);
        const pB = physics.getParticle(idxB);
        const xA = pA.pos[0]!;
        const xB = pB.pos[0]!;
        const vxA = pA.pos[0]! - pA.prevPos[0]!;
        const vxB = pB.pos[0]! - pB.prevPos[0]!;
        // mirror error: if symmetric, xA + xB should equal initial sum (0.3 + -0.3 = 0)
        return { xA, xB, mirrorErr: Math.abs(xA + xB), velMirrorErr: Math.abs(vxA + vxB) };
    },

    assert(samples) {
        const post = samples.slice(20); // after landing
        const maxMirrorErr = Math.max(...post.map(s => s.mirrorErr!));
        const maxVelErr    = Math.max(...post.map(s => s.velMirrorErr!));
        if (maxMirrorErr > 1e-4)
            return `Mirror position error ${maxMirrorErr.toExponential(3)} — collision breaks left/right symmetry`;
        if (maxVelErr > 1e-4)
            return `Mirror velocity error ${maxVelErr.toExponential(3)} — collision breaks left/right symmetry`;
        return null;
    },
};
