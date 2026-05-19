import type { Fixture } from '../TestHarness';
import { createGridMesh } from '../helpers';

// Mesh dropped onto a static floor obstacle.
// After settling (frame > 60), kinetic energy should decrease monotonically.
// Energy pumping from constraints/collisions shows up as spikes.

let pIndices: number[] = [];

export const meshSettle: Fixture = {
    name: 'mesh_settle — kinetic energy decreases after impact',
    frames: 180,
    gravity: [0, -9.81],

    setup(physics) {
        const mesh = createGridMesh(physics, 0, 1.5, 3, 3, 0.15, 1.0, 0.5, 0.05, 1e-4);
        pIndices = mesh.pIndices;
        // Static floor at y ≈ -0.5
        physics.setObstacle(0,
            new Float32Array([0, -1.5]),
            0, 1,
            new Float32Array([6, 0.2, 0, 0]),
            1, 0,
        );
        physics.numObstacles = 1;
    },

    collect(physics) {
        let ke = 0;
        for (const i of pIndices) {
            const p = physics.getParticle(i);
            const vx = p.pos[0]! - p.prevPos[0]!;
            const vy = p.pos[1]! - p.prevPos[1]!;
            ke += 0.5 * p.mass * (vx * vx + vy * vy);
        }
        return { ke };
    },

    assert(samples) {
        const postImpact = samples.slice(60);
        // Overall: final KE must be < 1% of initial post-impact KE (energy should dissipate)
        const keStart = postImpact[0]!.ke!;
        const keEnd = postImpact[postImpact.length - 1]!.ke!;
        if (keEnd > keStart * 0.01 + 1e-7)
            return `KE did not dissipate: ${keStart.toExponential(2)} → ${keEnd.toExponential(2)}`;
        // Spike check with noise floor: ignore if both values are below 1e-5
        for (let i = 1; i < postImpact.length; i++) {
            const prev = postImpact[i - 1]!.ke!;
            const curr = postImpact[i]!.ke!;
            if (prev > 1e-5 && curr > prev * 3.0)
                return `Energy spike at frame ${60 + i}: ${prev.toExponential(2)} → ${curr.toExponential(2)}`;
        }
        return null;
    },
};
