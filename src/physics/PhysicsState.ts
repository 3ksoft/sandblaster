import { MAX_PARTICLES, MAX_CONSTRAINTS, MAX_OBSTACLES, PARTICLE_STRIDE, CONSTRAINT_STRIDE, MAX_COLORS, CMD } from './types';
import { serializeParticle, serializeConstraint, serializeObstacle } from './Codec';

export class PhysicsState {
    particlesBuffer = new ArrayBuffer(MAX_PARTICLES * 40);
    particlesView = new DataView(this.particlesBuffer);

    constraintsBuffer = new ArrayBuffer(MAX_CONSTRAINTS * 56);
    constraintsView = new DataView(this.constraintsBuffer);

    obstaclesBuffer = new ArrayBuffer(MAX_OBSTACLES * 48);
    obstaclesView = new DataView(this.obstaclesBuffer);

    particleAlloc = new Uint8Array(MAX_PARTICLES);
    constraintAlloc = new Uint8Array(MAX_CONSTRAINTS);
    activeParticleIndices: number[] = [];

    numObstacles = 0;
    maxColor = 0;
    highestParticleIdx = -1;
    highestConstraintIdx = -1;

    numMpmParticles = 0;
    eraseActive = false;
    eraseRadiusSq = 0;
    erasePos = new Float32Array([0, 0]);

    commandQueue = new ArrayBuffer(32768 * 48);
    commandU32 = new Uint32Array(this.commandQueue);
    commandF32 = new Float32Array(this.commandQueue);
    numCommands = 0;

    particleColors = Array.from({ length: MAX_PARTICLES }, () => new Set<number>());
    colorCounts = new Int32Array(MAX_COLORS);

    constructor() {
        // Inicjalizacja pustych constraintów jako wyłączonych (idxA = -1)
        for (let i = 0; i < MAX_CONSTRAINTS; i++) {
            this.constraintsView.setInt32(i * 56 + 24, -1, true);
        }
    }

    pushCommand(cmdType: number, index: number, d0: number[], d1: number[], d0w_is_u32 = false, d1w_is_u32 = false) {
        if (this.numCommands >= 32768) return;
        const off = this.numCommands * 12;

        this.commandU32[off] = cmdType;
        this.commandU32[off + 1] = index;
        this.commandU32[off + 2] = 0;
        this.commandU32[off + 3] = 0;

        this.commandF32[off + 4] = d0[0] ?? 0;
        this.commandF32[off + 5] = d0[1] ?? 0;
        this.commandF32[off + 6] = d0[2] ?? 0;
        if (d0w_is_u32) this.commandU32[off + 7] = d0[3] ?? 0;
        else this.commandF32[off + 7] = d0[3] ?? 0;

        this.commandF32[off + 8] = d1[0] ?? 0;
        this.commandF32[off + 9] = d1[1] ?? 0;
        this.commandF32[off + 10] = d1[2] ?? 0;
        if (d1w_is_u32) this.commandU32[off + 11] = d1[3] ?? 0;
        else this.commandF32[off + 11] = d1[3] ?? 0;

        this.numCommands++;
    }

    pushCommandMpm(cmdType: number, index: number, px: number, py: number, mass: number, bulk: number, gamma: number, volume: number, type_mat: number, color: number) {
        if (this.numCommands >= 32768) return;
        const off = this.numCommands * 12;
        this.commandU32[off] = cmdType;
        this.commandU32[off + 1] = index;
        this.commandU32[off + 2] = 0;
        this.commandU32[off + 3] = 0;
        this.commandF32[off + 4] = px;
        this.commandF32[off + 5] = py;
        this.commandF32[off + 6] = mass;
        this.commandF32[off + 7] = bulk;
        this.commandF32[off + 8] = gamma;
        this.commandF32[off + 9] = volume;
        this.commandU32[off + 10] = type_mat;
        this.commandU32[off + 11] = color;
        this.numCommands++;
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
        const off = idx * 56;
        const a = this.constraintsView.getInt32(off + 24, true);
        const b = this.constraintsView.getInt32(off + 28, true);
        const c = this.constraintsView.getInt32(off + 32, true);
        const cTypeColor = this.constraintsView.getUint32(off + 4, true);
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
            new Uint8Array(this.particlesBuffer, idx * 40, 40).fill(0);
            this.pushCommand(CMD.REM_PARTICLE, idx, [0, 0, 0, 0], [0, 0, 0, 0]);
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
            this.constraintsView.setInt32(idx * 56 + 24, -1, true);
            this.pushCommand(CMD.REM_CONSTRAINT, idx, [0, 0, 0, 0], [0, 0, 0, 0]);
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
            breakThreshold,
            pad1: 0, pad2: 0
        }, this.constraintsView, idx * 56);

        const breakBits = new Uint32Array(new Float32Array([breakThreshold]).buffer)[0]!;

        if (this.numCommands >= 32768) return;
        const cmdOff = this.numCommands * 12;
        this.commandU32[cmdOff]     = CMD.SET_CONSTRAINT;
        this.commandU32[cmdOff + 1] = idx;
        this.commandU32[cmdOff + 2] = breakBits;       
        this.commandU32[cmdOff + 3] = 0;
        this.commandF32[cmdOff + 4] = a;
        this.commandF32[cmdOff + 5] = b;
        this.commandF32[cmdOff + 6] = c;
        this.commandU32[cmdOff + 7] = (color << 16) | cType; 
        this.commandF32[cmdOff + 8]  = restValue;
        this.commandF32[cmdOff + 9]  = comp;
        this.commandF32[cmdOff + 10] = anchor[0]!;
        this.commandF32[cmdOff + 11] = anchor[1]!;
        this.numCommands++;
    }

    setParticle(idx: number, pos: Float32Array, prevPos: Float32Array, mass: number, friction: number, radius: number, appearance: number = 0, flags: number = 0) {
        const meta = ((appearance & 0xFF) << 8) | ((flags & 0xFF) << 16);

        this.pushCommand(CMD.ADD_PARTICLE, idx, [pos[0]!, pos[1]!, prevPos[0]!, prevPos[1]!], [mass, friction, radius, meta], false, true);

        serializeParticle({
            friction, mass, object_data: meta,
            pos: [pos[0]!, pos[1]!],
            prevPos: [prevPos[0]!, prevPos[1]!],
            radius
        }, this.particlesView, idx * 40);
    }

    updateParticlePos(idx: number, pos: Float32Array) {
        this.particlesView.setFloat32(idx * 40 + 16, pos[0]!, true);
        this.particlesView.setFloat32(idx * 40 + 20, pos[1]!, true);
        this.particlesView.setFloat32(idx * 40 + 24, pos[0]!, true);
        this.particlesView.setFloat32(idx * 40 + 28, pos[1]!, true);
        this.pushCommand(CMD.MOVE_PARTICLE, idx, [pos[0]!, pos[1]!, pos[0]!, pos[1]!], [0, 0, 0, 0]);
    }

    applyImpulse(idx: number, vx: number, vy: number) {
        this.pushCommand(CMD.APPLY_IMPULSE, idx, [vx, vy, 0, 0], [0, 0, 0, 0]);
    }

    updateConstraintAnchor(idx: number, x: number, y: number) {
        this.pushCommand(CMD.UPDATE_ANCHOR, idx, [x, y, 0, 0], [0, 0, 0, 0]);
    }

    setObstacle(idx: number, pos: Float32Array, rotation: number, shapeType: number, params: Float32Array, appearance: number = 0, flags: number = 0) {
        const meta = (shapeType & 0xFF) | ((appearance & 0xFF) << 8) | ((flags & 0xFF) << 16);

        serializeObstacle({
            object_data: meta,
            params: [params[0] ?? 0, params[1] ?? 0, params[2] ?? 0, params[3] ?? 0],
            pos: [pos[0]!, pos[1]!],
            rotation
        }, this.obstaclesView, idx * 48);

        this.pushCommand(CMD.SET_OBSTACLE, idx, [pos[0]!, pos[1]!, rotation, meta], [params[0]!, params[1]!, params[2]!, params[3]!], true, false);
    }
}
