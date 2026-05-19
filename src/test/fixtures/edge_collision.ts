import type { Fixture } from '../TestHarness';
import { createGridMesh } from '../helpers';

// A fast-moving particle aimed at the center of a stationary mesh boundary edge.
// After N frames the particle must be on the correct side (not tunneled through).
// Tests solveEdgeCollisions pass introduced for anti-tunneling.

let shooterIdx = 0;
let edgeMidY = 0;

export const edgeCollision: Fixture = {
    name: 'edge_collision — fast particle does not tunnel through boundary edge',
    frames: 40,
    gravity: [0, 0],
    params: { collisionIterations: 4, constraintIterations: 6 },

    setup(physics) {
        // 2×1 mesh: boundary top edge runs along y ≈ 0.075 at x ∈ [-0.15, 0.15]
        const mesh = createGridMesh(physics, 0, 0, 2, 1, 0.15, 1.0, 0.5, 0.05, 1e-4);

        // Record approx top-edge Y (top row particles)
        const topIndices = mesh.pIndices.slice(3); // top row of 2×1 (3 cols, 2 rows)
        edgeMidY = physics.getParticle(topIndices[0]!).pos[1]!;

        // Shooter: tiny radius, starting well below the mesh, aimed straight up at high speed
        const startY = edgeMidY - 0.5;
        const [i] = physics.allocateParticles(1);
        shooterIdx = i!;
        const pos = new Float32Array([0, startY]);
        // prevPos behind to give upward velocity (Verlet: vel = pos - prevPos)
        const vel = 0.08; // world units per frame — fast enough to tunnel without the edge pass
        const prevPos = new Float32Array([0, startY - vel]);
        physics.setParticle(shooterIdx, pos, prevPos, 0.1, 0, 0.04, 2, 0);
    },

    collect(physics) {
        const p = physics.getParticle(shooterIdx);
        return { y: p.pos[1]!, vy: p.pos[1]! - p.prevPos[1]! };
    },

    assert(samples) {
        const last = samples[samples.length - 1]!;
        if (last.y! > edgeMidY + 0.3)
            return `Particle at y=${last.y!.toFixed(4)} tunneled through edge at y≈${edgeMidY.toFixed(4)}`;
        return null;
    },
};
