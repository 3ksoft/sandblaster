import type { MpmFixture } from '../MpmTestHarness';

// A single MPM particle dropped in empty space. Pure free-fall: there are no neighbors,
// no self-pressure, no obstacles — so the only force is gravity (vertical). vx MUST stay
// ~0. Any horizontal velocity means a spurious force (the smoking gun for "random forces",
// e.g. misaligned particle data from a wrong upload stride).
export const mpmSingleFreefall: MpmFixture = {
    name: 'mpm: single particle free-fall (vx must stay ~0)',
    frames: 60,
    setup: (physics) => {
        physics.spawnFluid(0, 5, 0.01, 0.01, 0.27, 0, 0x00aaff, 1.0, 800, 7);
    },
    collect: (parts) => {
        const p = parts[0] ?? { x: 0, y: 0, vx: 0, vy: 0, mass: 0, j: 1 };
        return { x: p.x, y: p.y, vx: p.vx, vy: p.vy, j: p.j };
    },
    assert: (samples) => {
        const maxVx = Math.max(...samples.map(s => Math.abs(s.vx)));
        if (!Number.isFinite(maxVx)) return 'NaN/Inf velocity';
        if (maxVx > 0.05) return `spurious horizontal velocity: max |vx| = ${maxVx.toFixed(4)} (free-fall should keep vx≈0)`;
        const lastVy = samples[samples.length - 1]!.vy;
        if (lastVy >= 0) return `particle not falling: final vy = ${lastVy.toFixed(3)}`;
        return null;
    },
};

// A small water blob spawned symmetric about x=0, free-falling. Tests for explosion
// (bounded speed, no NaN) and gross asymmetry (center of mass shouldn't drift sideways).
export const mpmBlobStability: MpmFixture = {
    name: 'mpm: water blob free-fall (no explosion, stays centered)',
    frames: 90,
    setup: (physics) => {
        physics.spawnFluid(-1, 3, 2, 2, 0.27, 0, 0x00aaff, 1.0, 800, 7);
    },
    collect: (parts) => {
        let maxSpeed = 0, comX = 0, comY = 0, m = 0, alive = 0;
        for (const p of parts) {
            if (p.mass <= 0) continue;
            alive++; m += p.mass; comX += p.x * p.mass; comY += p.y * p.mass;
            maxSpeed = Math.max(maxSpeed, Math.hypot(p.vx, p.vy));
        }
        return { maxSpeed, comX: m > 0 ? comX / m : 0, comY: m > 0 ? comY / m : 0, alive };
    },
    assert: (samples) => {
        const maxSpeed = Math.max(...samples.map(s => s.maxSpeed));
        if (!Number.isFinite(maxSpeed)) return 'NaN/Inf speed (explosion)';
        if (maxSpeed > 80) return `explosion: peak speed ${maxSpeed.toFixed(1)}`;
        const maxComX = Math.max(...samples.map(s => Math.abs(s.comX)));
        if (maxComX > 1.5) return `blob drifted sideways: max |comX| = ${maxComX.toFixed(2)} (spawned symmetric at x≈0)`;
        return null;
    },
};
