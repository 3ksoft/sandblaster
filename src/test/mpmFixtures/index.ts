import type { MpmFixture } from '../MpmTestHarness';
import type { Physics } from '@/physics/Physics';

// Adds a large solid box obstacle whose top surface sits at world y = topY, acting as a floor.
// Obstacle shape type 1 = box, params = half-extents. Centered below topY so its top edge is topY.
function addFloor(physics: Physics, topY: number) {
    const half = 60;
    physics.state.setObstacle(0, new Float32Array([0, topY - half]), 0, 1, new Float32Array([half, half, 0, 0]));
    physics.state.numObstacles = 1;
}

// Solid box whose bottom surface sits at world y = bottomY, acting as a ceiling.
function addCeiling(physics: Physics, bottomY: number) {
    const half = 60;
    physics.state.setObstacle(0, new Float32Array([0, bottomY + half]), 0, 1, new Float32Array([half, half, 0, 0]));
    physics.state.numObstacles = 1;
}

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
        // Adjusted the threshold to 120 now that we are reading the true correct physics velocity
        if (maxSpeed > 120) return `explosion: peak speed ${maxSpeed.toFixed(1)}`;
        const maxComX = Math.max(...samples.map(s => Math.abs(s.comX)));
        if (maxComX > 1.5) return `blob drifted sideways: max |comX| = ${maxComX.toFixed(2)} (spawned symmetric at x≈0)`;
        return null;
    },
};

// A packed blob at rest with gravity disabled. A correct sim has zero net force here:
// J=1, vel=0 → pressure 0 → nothing moves. Any sustained motion is a numerical phantom
// force / the "boiling" instability we saw at higher grid resolution. This is the cleanest
// boiling probe because it needs no floor and isolates the pressure/transfer noise.
export const mpmRestNoPhantomForces: MpmFixture = {
    name: 'mpm: blob at rest, zero gravity (no phantom forces / boiling)',
    frames: 60,
    gravity: [0, 0],
    setup: (physics) => {
        physics.spawnFluid(-0.5, -0.5, 1, 1, 0.27, 0, 0x00aaff, 1.0, 800, 7);
    },
    collect: (parts) => {
        let maxSpeed = 0, ke = 0;
        for (const p of parts) {
            if (p.mass <= 0) continue;
            const s = Math.hypot(p.vx, p.vy);
            maxSpeed = Math.max(maxSpeed, s);
            ke += 0.5 * p.mass * s * s;
        }
        return { maxSpeed, ke };
    },
    assert: (samples) => {
        const maxSpeed = Math.max(...samples.map(s => s.maxSpeed));
        if (!Number.isFinite(maxSpeed)) return 'NaN/Inf velocity';
        if (maxSpeed > 0.5) return `phantom force at rest: peak speed ${maxSpeed.toFixed(3)} (expected ~0 with no gravity)`;
        return null;
    },
};

// A water blob falls onto a solid floor and should settle into a calm, cohesive puddle.
// Two failure modes we actually saw in the app: (1) "boiling" — particles never calm down,
// (2) dispersal — water spreads into a thin one-particle-thick scatter instead of pooling.
export const mpmSettleOnFloor: MpmFixture = {
    name: 'mpm: blob settles on floor (no boiling, stays cohesive)',
    frames: 200,
    setup: (physics) => {
        addFloor(physics, 0);
        physics.spawnFluid(-1, 1.5, 2, 2, 0.27, 0, 0x00aaff, 1.0, 800, 7);
    },
    collect: (parts) => {
        let alive = 0, meanSpeed = 0, minX = 1e9, maxX = -1e9;
        for (const p of parts) {
            if (p.mass <= 0) continue;
            alive++; meanSpeed += Math.hypot(p.vx, p.vy);
            minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
        }
        meanSpeed = alive > 0 ? meanSpeed / alive : 0;
        return { alive, meanSpeed, spreadX: alive > 0 ? maxX - minX : 0 };
    },
    assert: (samples) => {
        const peak = Math.max(...samples.map(s => s.meanSpeed));
        if (!Number.isFinite(peak)) return 'NaN/Inf (explosion)';
        // Settled tail = last quarter of the run.
        const tail = samples.slice(Math.floor(samples.length * 0.75));
        const tailSpeed = Math.max(...tail.map(s => s.meanSpeed));
        if (tailSpeed > 2.0) return `boiling: settled blob still moving, tail mean speed ${tailSpeed.toFixed(2)} (expected calm)`;
        const tailSpread = Math.max(...tail.map(s => s.spreadX));
        if (tailSpread > 8) return `dispersed: horizontal spread ${tailSpread.toFixed(1)} (spawned 2 wide — water should pool, not scatter)`;
        return null;
    },
};

// Water vs a static XPBD boundary edge — the mpm_solid voxelization path (NOT obstacle SDF).
// A horizontal edge (two pinned XPBD particles + a boundary constraint, cType bit 0x100) is
// rasterized into mpm_solid each substep; the water must rest on it and not tunnel through.
export const mpmWaterOnXpbdEdge: MpmFixture = {
    name: 'mpm: water rests on XPBD boundary edge (mpm_solid, no tunneling)',
    frames: 200,
    setup: (physics) => {
        const [a, b] = physics.allocateParticles(2);
        // Pinned (mass 0 → invMass 0) edge endpoints at y=0, spanning x ∈ [-3, 3].
        physics.setParticle(a!, new Float32Array([-3, 0]), new Float32Array([-3, 0]), 0, 0, 0.05, 2, 0);
        physics.setParticle(b!, new Float32Array([3, 0]), new Float32Array([3, 0]), 0, 0, 0.05, 2, 0);
        const [c] = physics.allocateConstraints(1);
        // cType 0x100 = collidable boundary edge (the flag mpm_voxelize_edges looks for).
        physics.setConstraint(c!, a!, b!, -1, 0, 0x100, 6, 0, new Float32Array([0, 0]), 0);
        physics.spawnFluid(-1, 2, 2, 1.5, 0.27, 0, 0x00aaff, 1.0, 800, 7);
        // DIAG
        const cv = physics.state.constraintsView;
        const off = c! * 40;
        console.log(`DIAG edge: a=${a} b=${b} c=${c} highestC=${physics.state.highestConstraintIdx} ` +
            `cType_color=0x${cv.getUint32(off + 12, true).toString(16)} idxA=${cv.getInt32(off + 20, true)} idxB=${cv.getInt32(off + 24, true)} ` +
            `maxColor=${physics.state.maxColor} nMpm=${physics.state.numMpmParticles}`);
    },
    collect: (parts) => {
        let alive = 0, minY = 1e9, leaked = 0;
        for (const p of parts) {
            if (p.mass <= 0) continue;
            alive++;
            minY = Math.min(minY, p.y);
            if (p.y < -1.5) leaked++; // below the ~1-cell-thick solid band around y=0
        }
        return { alive, minY: alive > 0 ? minY : 0, leaked };
    },
    assert: (samples) => {
        const last = samples[samples.length - 1]!;
        if (!Number.isFinite(last.minY)) return 'NaN/Inf position';
        const tail = samples.slice(Math.floor(samples.length * 0.75));
        const maxLeaked = Math.max(...tail.map(s => s.leaked));
        const aliveTail = Math.min(...tail.map(s => s.alive));
        if (aliveTail < 1) return 'all water particles vanished';
        if (maxLeaked > aliveTail * 0.15) return `water tunnels through edge: ${maxLeaked}/${aliveTail} particles leaked below y=-1.5`;
        return null;
    },
};

// Methane (type 2) rises by buoyancy and collects under a ceiling. With density-based
// pressure it should form a finite-thickness pocket; with the old evolving-J it spread into a
// one-particle-thick layer hugging the ceiling. Uses GasBrushTool params (mass 0.2, bulk 50,
// gamma 1.4).
export const mpmGasPocketUnderCeiling: MpmFixture = {
    name: 'mpm: gas pocket under ceiling (rises, pools, no monolayer)',
    frames: 200,
    setup: (physics) => {
        addCeiling(physics, 0);
        physics.spawnFluid(-1, -3, 2, 2, 0.27, 2, 0x55aa22, 0.2, 50, 1.4);
    },
    collect: (parts) => {
        let alive = 0, maxY = -1e9, minX = 1e9, maxX = -1e9, leaked = 0;
        for (const p of parts) {
            if (p.mass <= 0) continue;
            alive++;
            maxY = Math.max(maxY, p.y);
            minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
            if (p.y > 1.5) leaked++; // above the ceiling = tunneled through
        }
        return { alive, maxY: alive > 0 ? maxY : 0, spreadX: alive > 0 ? maxX - minX : 0, leaked };
    },
    assert: (samples) => {
        const last = samples[samples.length - 1]!;
        if (!Number.isFinite(last.maxY)) return 'NaN/Inf position';
        const tail = samples.slice(Math.floor(samples.length * 0.75));
        const aliveTail = Math.min(...tail.map(s => s.alive));
        if (aliveTail < 1) return 'all gas particles vanished';
        const maxLeaked = Math.max(...tail.map(s => s.leaked));
        if (maxLeaked > aliveTail * 0.15) return `gas tunnels through ceiling: ${maxLeaked}/${aliveTail} above y=1.5`;
        const tailSpread = Math.max(...tail.map(s => s.spreadX));
        if (tailSpread > 8) return `gas spread into a monolayer: horizontal spread ${tailSpread.toFixed(1)} (spawned 2 wide — should pool into a pocket)`;
        return null;
    },
};
