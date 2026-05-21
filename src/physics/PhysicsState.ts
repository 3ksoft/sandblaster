import { MAX_PARTICLES, MAX_CONSTRAINTS, MAX_OBSTACLES, MAX_COLORS, MPM_MAX_PARTICLES } from './types';
import { serializeParticle, serializeConstraint, serializeObstacle, serializeMpmParticle } from './Codec';

export class PhysicsState {
    particlesBuffer = new ArrayBuffer(MAX_PARTICLES * 32);
    particlesView = new DataView(this.particlesBuffer);

    constraintsBuffer = new ArrayBuffer(MAX_CONSTRAINTS * 40);
    constraintsView = new DataView(this.constraintsBuffer);

    obstaclesBuffer = new ArrayBuffer(MAX_OBSTACLES * 32);
    obstaclesView = new DataView(this.obstaclesBuffer);

    particleAlloc = new Uint8Array(MAX_PARTICLES);
    constraintAlloc = new Uint8Array(MAX_CONSTRAINTS);
    activeParticleIndices: number[] = [];

    numObstacles = 0;
    maxColor = 0;
    highestParticleIdx = -1;
    highestConstraintIdx = -1;

    numMpmParticles = 0;
    mpmParticlesBuffer = new ArrayBuffer(MPM_MAX_PARTICLES * 80);
    mpmParticlesView = new DataView(this.mpmParticlesBuffer);

    // MPM ring buffer: when mpmCap > 0, spawning past the cap recycles the
    // oldest particle (FIFO). mpmDirtySlots holds recycled slots that must be
    // re-uploaded since the incremental upload only covers freshly appended ones.
    mpmCap = 0;
    mpmWriteHead = 0;
    mpmDirtySlots: number[] = [];

    eraseActive = false;
    eraseRadiusSq = 0;
    erasePos = new Float32Array([0, 0]);

    particleColors = Array.from({ length: MAX_PARTICLES }, () => new Set<number>());
    colorCounts = new Int32Array(MAX_COLORS);

    constructor() {
        // Inicjalizacja pustych constraintów jako wyłączonych (idxA = -1)
        // idxA znajduje się na offsecie 20 w nowej strukturze Constraint
        for (let i = 0; i < MAX_CONSTRAINTS; i++) {
            this.constraintsView.setInt32(i * 40 + 20, -1, true);
        }
    }

    setMpmParticle(idx: number, mpm: any) {
        serializeMpmParticle(mpm, this.mpmParticlesView, idx * 80);
    }

    assignColor(a: number, b: number, c: number = -1): number {
        if (b < 0 && c < 0) return 0;

        let color = 0;
        const setA = this.particleColors[a];
        const setB = b >= 0 ? this.particleColors[b] : undefined;
        const setC = c >= 0 ? this.particleColors[c] : undefined;

        while ((setA?.has(color)) || (setB?.has(color)) || (setC?.has(color))) color++;

        if (color >= MAX_COLORS) {
            throw new Error(`Constraint coloring exceeded MAX_COLORS=${MAX_COLORS}. Increase MAX_COLORS.`);
        }

        setA?.add(color);
        setB?.add(color);
        setC?.add(color);

        this.colorCounts[color]!++;
        while (this.maxColor < MAX_COLORS - 1 && this.colorCounts[this.maxColor + 1]! > 0) this.maxColor++;
        return color;
    }

    removeConstraintColor(idx: number) {
        const off = idx * 40;
        // idxA (20), idxB (24), idxC (28), cType_color (12)
        const a = this.constraintsView.getInt32(off + 20, true);
        const b = this.constraintsView.getInt32(off + 24, true);
        const c = this.constraintsView.getInt32(off + 28, true);
        const cTypeColor = this.constraintsView.getUint32(off + 12, true);
        const color = (cTypeColor >>> 16) & 0xFFFF;

        if (a < 0) return;

        this.particleColors[a]?.delete(color);
        if (b >= 0) this.particleColors[b]?.delete(color);
        if (c >= 0) this.particleColors[c]?.delete(color);

        this.colorCounts[color]!--;
        while (this.maxColor > 0 && this.colorCounts[this.maxColor] === 0) this.maxColor--;
    }

    allocateParticles(count: number): number[] {
        const indices: number[] = [];
        for (let i = 0; i < MAX_PARTICLES && indices.length < count; i++) {
            if (!this.particleAlloc[i]) {
                this.particleAlloc[i] = 1;
                indices.push(i);
                this.activeParticleIndices.push(i);
                this.highestParticleIdx = Math.max(this.highestParticleIdx, i);
            }
        }
        return indices;
    }

    releaseParticles(indices: number[]) {
        let needsRecalc = false;
        const set = new Set(indices);
        this.activeParticleIndices = this.activeParticleIndices.filter(i => !set.has(i));

        for (const idx of indices) {
            if (idx === this.highestParticleIdx) needsRecalc = true;
            this.particleAlloc[idx] = 0;
            this.particleColors[idx]?.clear();
            new Uint8Array(this.particlesBuffer, idx * 32, 32).fill(0);
        }

        if (needsRecalc) {
            this.highestParticleIdx = -1;
            for (let i = MAX_PARTICLES - 1; i >= 0; i--) {
                if (this.particleAlloc[i]) { this.highestParticleIdx = i; break; }
            }
        }
    }

    allocateConstraints(count: number): number[] {
        const indices: number[] = [];
        for (let i = 0; i < MAX_CONSTRAINTS && indices.length < count; i++) {
            if (!this.constraintAlloc[i]) {
                this.constraintAlloc[i] = 1;
                indices.push(i);
                this.highestConstraintIdx = Math.max(this.highestConstraintIdx, i);
            }
        }
        return indices;
    }

    releaseConstraints(indices: number[]) {
        let needsRecalc = false;
        for (const idx of indices) {
            if (idx === this.highestConstraintIdx) needsRecalc = true;
            this.removeConstraintColor(idx);
            this.constraintAlloc[idx] = 0;
            // Dezaktywacja constraintu (idxA = -1) na offsecie 20
            this.constraintsView.setInt32(idx * 40 + 20, -1, true);
        }
        if (needsRecalc) {
            this.highestConstraintIdx = -1;
            for (let i = MAX_CONSTRAINTS - 1; i >= 0; i--) {
                if (this.constraintAlloc[i]) { this.highestConstraintIdx = i; break; }
            }
        }
    }

    setConstraint(idx: number, a: number, b: number, c: number, color: number, cType: number, restValue: number, comp: number, anchor: Float32Array, breakThreshold: number = 0) {
        serializeConstraint({
            idxA: a, idxB: b, idxC: c,
            cType_color: (color << 16) | cType,
            restValue, compliance: comp,
            extra: [anchor[0] ?? 0, anchor[1] ?? 0],
            lambda: 0,
            breakThreshold
        }, this.constraintsView, idx * 40);
    }

    setParticle(idx: number, pos: Float32Array, prevPos: Float32Array, mass: number, friction: number, radius: number, appearance: number = 0, flags: number = 0) {
        const meta = ((appearance & 0xFF) << 8) | ((flags & 0xFF) << 16);

        serializeParticle({
            friction, mass, object_data: meta,
            pos: [pos[0]!, pos[1]!],
            prevPos: [prevPos[0]!, prevPos[1]!],
            radius
        }, this.particlesView, idx * 32);
    }

    updateParticlePos(idx: number, pos: Float32Array) {
        // pos jest na offsecie 0, prevPos jest na offsecie 8 w nowej strukturze Particle
        this.particlesView.setFloat32(idx * 32 + 0, pos[0]!, true);
        this.particlesView.setFloat32(idx * 32 + 4, pos[1]!, true);
        this.particlesView.setFloat32(idx * 32 + 8, pos[0]!, true);
        this.particlesView.setFloat32(idx * 32 + 12, pos[1]!, true);
    }

    applyImpulse(idx: number, vx: number, vy: number) {
        const off = idx * 32;
        // W fizyce Verlet, modyfikacja prevPos skutkuje natychmiastową zmianą prędkości
        const px = this.particlesView.getFloat32(off + 8, true);
        const py = this.particlesView.getFloat32(off + 12, true);
        this.particlesView.setFloat32(off + 8, px - vx, true);
        this.particlesView.setFloat32(off + 12, py - vy, true);
    }

    updateConstraintAnchor(idx: number, x: number, y: number) {
        const off = idx * 40;
        // extra znajduje się na offsecie 0
        this.constraintsView.setFloat32(off, x, true);
        this.constraintsView.setFloat32(off + 4, y, true);
    }

    setObstacle(idx: number, pos: Float32Array, rotation: number, shapeType: number, params: Float32Array, appearance: number = 0, flags: number = 0) {
        const meta = (shapeType & 0xFF) | ((appearance & 0xFF) << 8) | ((flags & 0xFF) << 16);

        serializeObstacle({
            object_data: meta,
            params: [params[0] ?? 0, params[1] ?? 0, params[2] ?? 0, params[3] ?? 0],
            pos: [pos[0]!, pos[1]!],
            rotation
        }, this.obstaclesView, idx * 32);
    }
}
