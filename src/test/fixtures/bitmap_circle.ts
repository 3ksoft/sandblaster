import type { Fixture } from '../TestHarness';
import { createMeshFromBitmap, collectMeshMetrics } from '../helpers';
import { circleBitmap } from '../bitmap';

// Control case: circle is maximally symmetric — any phantom angular momentum means
// the mesh generator or constraint solver introduces bias.

let pIndices: number[] = [];

export const bitmapCircle: Fixture = {
    name: 'bitmap_circle — symmetric mesh, no phantom angular momentum',
    frames: 120,
    gravity: [0, 0],
    params: { collisionIterations: 0 },

    async setup(physics) {
        const mesh = await createMeshFromBitmap(physics, circleBitmap(128, 128), { scale: 1.5 });
        pIndices = mesh?.pIndices ?? [];
    },

    collect(physics) {
        const m = collectMeshMetrics(physics, pIndices);
        return { comX: m.comX, comY: m.comY, maxSpeed: m.maxSpeed, angVel: m.angVel };
    },

    assert(samples) {
        const maxSpeed = Math.max(...samples.map(s => s.maxSpeed!));
        const maxAngVel = Math.max(...samples.map(s => Math.abs(s.angVel!)));
        if (maxSpeed > 0.002)
            return `Max speed ${maxSpeed.toFixed(5)} — phantom force in circle mesh`;
        if (maxAngVel > 0.002)
            return `Angular vel ${maxAngVel.toFixed(5)} — phantom torque in circle mesh`;
        return null;
    },
};
