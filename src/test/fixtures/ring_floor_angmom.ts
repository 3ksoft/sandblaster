import type { Fixture } from '../TestHarness';
import { createMeshFromBitmap, collectMeshMetrics } from '../helpers';
import { ringBitmap } from '../bitmap';

// Ring dropped onto flat floor under gravity.
// Tracks angular momentum frame by frame.
// Growing monotonically → collision is pumping torque into the ring.
// Bounded/oscillatory → jitter from constraint solver (less severe).

let pIndices: number[] = [];

function angularMomentum(physics: any, indices: number[]): number {
    let comX = 0, comY = 0;
    for (const i of indices) { const p = physics.getParticle(i); comX += p.pos[0]; comY += p.pos[1]; }
    comX /= indices.length; comY /= indices.length;
    let L = 0;
    for (const i of indices) {
        const p = physics.getParticle(i);
        const rx = p.pos[0] - comX, ry = p.pos[1] - comY;
        const vx = p.pos[0] - p.prevPos[0], vy = p.pos[1] - p.prevPos[1];
        L += rx * vy - ry * vx;
    }
    return L;
}

export const ringFloorAngmom: Fixture = {
    name: 'ring_floor_angmom — ring on floor, angular momentum should not grow monotonically',
    frames: 180,
    gravity: [0, -9.81],

    async setup(physics) {
        const mesh = await createMeshFromBitmap(physics, ringBitmap(128, 128), { scale: 1.5, cy: 1.5 });
        pIndices = mesh?.pIndices ?? [];
        physics.setObstacle(0, new Float32Array([0, -0.5]), 0, 1, new Float32Array([8, 0.2, 0, 0]), 1, 0);
        physics.numObstacles = 1;
    },

    collect(physics) {
        const L = angularMomentum(physics, pIndices);
        const m = collectMeshMetrics(physics, pIndices);
        return { L, absL: Math.abs(L), comY: m.comY, maxSpeed: m.maxSpeed };
    },

    assert(samples) {
        // Check if |L| increases in a sustained trend after settling (frame 60+)
        const post = samples.slice(60);
        if (post.length < 10) return null;

        // Linear regression slope of |L| over post-landing frames
        const n = post.length;
        const xs = post.map((_, i) => i);
        const ys = post.map(s => s.absL!);
        const mx = xs.reduce((a, b) => a + b, 0) / n;
        const my = ys.reduce((a, b) => a + b, 0) / n;
        const slope = xs.reduce((s, x, i) => s + (x - mx) * (ys[i]! - my), 0) /
                      xs.reduce((s, x) => s + (x - mx) ** 2, 0);

        const maxL = Math.max(...ys);

        if (slope > 1e-6)
            return `|L| growing at ${slope.toExponential(2)}/frame after settling — collision pumps torque (max |L|=${maxL.toExponential(2)})`;
        if (maxL > 0.01)
            return `Peak |L|=${maxL.toExponential(2)} too large — significant phantom torque from floor`;
        return null;
    },
};
