import type { Fixture } from '../TestHarness';
import { createMeshFromBitmap, collectMeshMetrics } from '../helpers';
import { rectBitmap } from '../bitmap';

// Rectangle is symmetric on both axes — if circle passes but rect fails,
// the triangulation is biased toward diagonal edges.

let pIndices: number[] = [];

export const bitmapRect: Fixture = {
    name: 'bitmap_rect — symmetric mesh, zero gravity, no phantom spin',
    frames: 120,
    gravity: [0, 0],
    params: { collisionIterations: 0 },

    async setup(physics) {
        const mesh = await createMeshFromBitmap(physics, rectBitmap(128, 128), { scale: 1.5 });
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
            return `COM drifted ${drift.toFixed(5)} — phantom force in rect`;
        if (maxAngVel > 0.002)
            return `Angular vel ${maxAngVel.toFixed(5)} — phantom spin in rect`;
        if (maxSpeed > 0.002)
            return `Max speed ${maxSpeed.toFixed(5)} — residual motion in rect`;
        return null;
    },
};
