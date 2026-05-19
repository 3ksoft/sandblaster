import type { Fixture } from '../TestHarness';

// Particle with zero friction dropped onto a flat floor.
// The only force should be the normal reaction — no horizontal component.
// If horizontal velocity grows, solveCollisions introduces tangential force from normal correction.

let pIdx = 0;

export const particleFrictionlessFloor: Fixture = {
    name: 'particle_frictionless_floor — zero friction, no horizontal velocity from collision',
    frames: 120,
    gravity: [0, -9.81],

    setup(physics) {
        const [i] = physics.allocateParticles(1);
        pIdx = i!;
        const pos = new Float32Array([0, 0.5]);
        physics.setParticle(pIdx, pos, new Float32Array([0, 0.5]), 1.0, 0.0, 0.05, 2, 0);
        // flat floor at y = -0.5
        physics.setObstacle(0, new Float32Array([0, -0.5]), 0, 1, new Float32Array([5, 0.2, 0, 0]), 1, 0);
        physics.numObstacles = 1;
    },

    collect(physics) {
        const p = physics.getParticle(pIdx);
        const vx = p.pos[0]! - p.prevPos[0]!;
        return { x: p.pos[0]!, vx };
    },

    assert(samples) {
        // After first 10 frames (landing), horizontal velocity must stay zero
        const post = samples.slice(10);
        const maxVx = Math.max(...post.map(s => Math.abs(s.vx!)));
        if (maxVx > 1e-5)
            return `Horizontal velocity ${maxVx.toExponential(3)} from frictionless floor — normal correction leaks tangential force`;
        return null;
    },
};
