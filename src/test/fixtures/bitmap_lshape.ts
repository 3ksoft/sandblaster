import type { Fixture } from '../TestHarness';
import { createMeshFromBitmap, collectMeshMetrics } from '../helpers';
import { lShapeBitmap } from '../bitmap';

// L-shape is asymmetric — this is the most likely shape to show the "always rotates left" bug.
// Under zero gravity, an ideal XPBD mesh at rest should produce zero angular velocity.
// Any non-zero spin reveals phantom torque from the constraint solver or triangulation.

let pIndices: number[] = [];

export const bitmapLShape: Fixture = {
    name: 'bitmap_lshape — asymmetric mesh, zero gravity, checks for phantom spin',
    frames: 300,
    gravity: [0, 0],
    params: { collisionIterations: 0 },

    async setup(physics) {
        const mesh = await createMeshFromBitmap(physics, lShapeBitmap(128, 128), { scale: 1.5 });
        pIndices = mesh?.pIndices ?? [];
    },

    collect(physics) {
        const m = collectMeshMetrics(physics, pIndices);
        return { comX: m.comX, comY: m.comY, maxSpeed: m.maxSpeed, angVel: m.angVel };
    },

    assert(samples) {
        const first = samples[0]!;
        const last = samples[samples.length - 1]!;
        const drift = Math.hypot(last.comX! - first.comX!, last.comY! - first.comY!);
        const maxAngVel = Math.max(...samples.map(s => Math.abs(s.angVel!)));
        const maxSpeed = Math.max(...samples.map(s => s.maxSpeed!));

        if (drift > 0.005)
            return `COM drifted ${drift.toFixed(5)} — phantom force in L-shape`;
        if (maxAngVel > 0.002)
            return `Angular vel ${maxAngVel.toFixed(5)} — phantom spin in L-shape`;
        if (maxSpeed > 0.002)
            return `Max speed ${maxSpeed.toFixed(5)} — residual motion in L-shape`;
        return null;
    },
};
