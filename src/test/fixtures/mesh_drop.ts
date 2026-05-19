import type { Fixture } from '../TestHarness';
import { createGridMesh, collectMeshMetrics } from '../helpers';

const HORIZONTAL_DRIFT_THRESHOLD = 0.05;
const ANGULAR_VEL_THRESHOLD = 0.01;

let pIndices: number[] = [];
let initialComX = 0;

export const meshDrop: Fixture = {
    name: 'mesh_drop — falls straight, no horizontal drift or spin',
    frames: 120,
    gravity: [0, -9.81],
    params: { collisionIterations: 0 },

    setup(physics) {
        const mesh = createGridMesh(physics, 0, 2, 3, 3, 0.15, 1.0, 0.5, 0.05, 1e-4);
        pIndices = mesh.pIndices;
        initialComX = 0;
    },

    collect(physics, frame) {
        const m = collectMeshMetrics(physics, pIndices);
        if (frame === 0) initialComX = m.comX;
        return { comX: m.comX, comY: m.comY, xDrift: Math.abs(m.comX - initialComX), angVel: m.angVel };
    },

    assert(samples) {
        const maxDrift = Math.max(...samples.map(s => s.xDrift!));
        const maxAngVel = Math.max(...samples.map(s => Math.abs(s.angVel!)));

        if (maxDrift > HORIZONTAL_DRIFT_THRESHOLD)
            return `Horizontal drift ${maxDrift.toFixed(5)} (threshold ${HORIZONTAL_DRIFT_THRESHOLD})`;
        if (maxAngVel > ANGULAR_VEL_THRESHOLD)
            return `Angular velocity ${maxAngVel.toFixed(5)} (threshold ${ANGULAR_VEL_THRESHOLD})`;
        return null;
    },
};
