import type { Fixture } from '../TestHarness';
import { createGridMesh, collectMeshMetrics } from '../helpers';

const THRESHOLD_SPEED = 0.001;
const THRESHOLD_DRIFT = 0.002;

let pIndices: number[] = [];

export const meshDrift: Fixture = {
    name: 'mesh_drift — zero gravity, mesh should stay still',
    frames: 300,
    gravity: [0, 0],
    params: { collisionIterations: 0 }, // no obstacles to hit

    setup(physics) {
        const mesh = createGridMesh(physics, 0, 0, 3, 3, 0.15, 1.0, 0.5, 0.05, 1e-4);
        pIndices = mesh.pIndices;
    },

    collect(physics, frame) {
        const m = collectMeshMetrics(physics, pIndices);
        return { comX: m.comX, comY: m.comY, maxSpeed: m.maxSpeed, angVel: m.angVel };
    },

    assert(samples) {
        const first = samples[0]!;
        const last = samples[samples.length - 1]!;
        const drift = Math.hypot(last.comX! - first.comX!, last.comY! - first.comY!);
        const maxSpeed = Math.max(...samples.map(s => s.maxSpeed!));
        const maxAngVel = Math.max(...samples.map(s => Math.abs(s.angVel!)));

        if (drift > THRESHOLD_DRIFT)
            return `COM drifted ${drift.toFixed(5)} (threshold ${THRESHOLD_DRIFT}) — phantom force`;
        if (maxSpeed > THRESHOLD_SPEED)
            return `Max particle speed ${maxSpeed.toFixed(5)} (threshold ${THRESHOLD_SPEED}) — phantom force`;
        if (maxAngVel > THRESHOLD_SPEED)
            return `Angular velocity ${maxAngVel.toFixed(5)} (threshold ${THRESHOLD_SPEED}) — phantom rotation`;
        return null;
    },
};
