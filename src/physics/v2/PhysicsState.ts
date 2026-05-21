import {
	MAX_COLORS,
	MAX_CONSTRAINTS,
	MAX_OBSTACLES,
	MAX_PARTICLES,
	MPM_MAX_PARTICLES,
} from "../types";
import {
	type MpmParticle,
	SIZEOF_Constraint,
	SIZEOF_MpmParticle,
	SIZEOF_Obstacle,
	SIZEOF_Particle,
	serializeConstraint,
	serializeMpmParticle,
	serializeObstacle,
	serializeParticle,
} from "./Codec";

// Offsety pól użytecznych do częściowych updateów (pos, prevPos, idxA, cType_color).
// Pochodzą z auto-gen Codec.ts; trzymane jako stałe, bo Edit gorącej ścieżki przez
// pełny deserialize+serialize byłby kosztowny.
const OFF_PARTICLE_POS = 0;
const OFF_PARTICLE_PREV = 8;
const OFF_CONSTRAINT_EXTRA = 0;
const OFF_CONSTRAINT_CTYPE_COLOR = 12;
const OFF_CONSTRAINT_IDX_A = 20;
const OFF_CONSTRAINT_IDX_B = 24;
const OFF_CONSTRAINT_IDX_C = 28;

export class PhysicsState {
	particlesBuffer = new ArrayBuffer(MAX_PARTICLES * SIZEOF_Particle);
	particlesView = new DataView(this.particlesBuffer);

	constraintsBuffer = new ArrayBuffer(MAX_CONSTRAINTS * SIZEOF_Constraint);
	constraintsView = new DataView(this.constraintsBuffer);

	obstaclesBuffer = new ArrayBuffer(MAX_OBSTACLES * SIZEOF_Obstacle);
	obstaclesView = new DataView(this.obstaclesBuffer);

	particleAlloc = new Uint8Array(MAX_PARTICLES);
	constraintAlloc = new Uint8Array(MAX_CONSTRAINTS);
	activeParticleIndices: number[] = [];

	numObstacles = 0;
	maxColor = 0;
	highestParticleIdx = -1;
	highestConstraintIdx = -1;

	numMpmParticles = 0;
	mpmParticlesBuffer = new ArrayBuffer(MPM_MAX_PARTICLES * SIZEOF_MpmParticle);
	mpmParticlesView = new DataView(this.mpmParticlesBuffer);

	// MPM ring buffer (FIFO recycle gdy mpmCap > 0).
	mpmCap = 0;
	mpmWriteHead = 0;
	mpmDirtySlots: number[] = [];

	eraseActive = false;
	eraseRadiusSq = 0;
	erasePos = new Float32Array([0, 0]);

	particleColors = Array.from({ length: MAX_PARTICLES }, () => new Set<number>());
	colorCounts = new Int32Array(MAX_COLORS);

	constructor() {
		// Init: wszystkie constrainty wyłączone (idxA = -1).
		for (let i = 0; i < MAX_CONSTRAINTS; i++) {
			this.constraintsView.setInt32(i * SIZEOF_Constraint + OFF_CONSTRAINT_IDX_A, -1, true);
		}
	}

	setMpmParticle(idx: number, mpm: Omit<MpmParticle, never>) {
		serializeMpmParticle(mpm as MpmParticle, this.mpmParticlesView, idx * SIZEOF_MpmParticle);
	}

	assignColor(a: number, b: number, c: number = -1): number {
		if (b < 0 && c < 0) return 0;

		let color = 0;
		const setA = this.particleColors[a];
		const setB = b >= 0 ? this.particleColors[b] : undefined;
		const setC = c >= 0 ? this.particleColors[c] : undefined;

		while (setA?.has(color) || setB?.has(color) || setC?.has(color)) color++;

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
		const off = idx * SIZEOF_Constraint;
		const a = this.constraintsView.getInt32(off + OFF_CONSTRAINT_IDX_A, true);
		const b = this.constraintsView.getInt32(off + OFF_CONSTRAINT_IDX_B, true);
		const c = this.constraintsView.getInt32(off + OFF_CONSTRAINT_IDX_C, true);
		const cTypeColor = this.constraintsView.getUint32(off + OFF_CONSTRAINT_CTYPE_COLOR, true);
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
		this.activeParticleIndices = this.activeParticleIndices.filter((i) => !set.has(i));

		for (const idx of indices) {
			if (idx === this.highestParticleIdx) needsRecalc = true;
			this.particleAlloc[idx] = 0;
			this.particleColors[idx]?.clear();
			new Uint8Array(this.particlesBuffer, idx * SIZEOF_Particle, SIZEOF_Particle).fill(0);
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
			this.constraintsView.setInt32(idx * SIZEOF_Constraint + OFF_CONSTRAINT_IDX_A, -1, true);
		}
		if (needsRecalc) {
			this.highestConstraintIdx = -1;
			for (let i = MAX_CONSTRAINTS - 1; i >= 0; i--) {
				if (this.constraintAlloc[i]) { this.highestConstraintIdx = i; break; }
			}
		}
	}

	setConstraint(
		idx: number,
		a: number, b: number, c: number,
		color: number, cType: number,
		restValue: number, comp: number,
		anchor: Float32Array,
		breakThreshold: number = 0,
	) {
		serializeConstraint({
			idxA: a, idxB: b, idxC: c,
			cType_color: (color << 16) | cType,
			restValue, compliance: comp,
			extra: [anchor[0] ?? 0, anchor[1] ?? 0],
			lambda: 0,
			breakThreshold,
		}, this.constraintsView, idx * SIZEOF_Constraint);
	}

	/**
	 * v1 API zachowane: `appearance` (5 bitów) wpada w `flags.material_type`,
	 * `flags` (byte) jest mapowane bitowo: bit 0 → selected, bit 1 → isAlwaysSimulated,
	 * bit 2 → isStatic. Renderer port (M3) sięgnie po `ParticleFlags` bezpośrednio.
	 */
	setParticle(
		idx: number,
		pos: Float32Array, prevPos: Float32Array,
		mass: number, friction: number, radius: number,
		appearance: number = 0, flags: number = 0,
	) {
		serializeParticle({
			pos: [pos[0]!, pos[1]!],
			prevPos: [prevPos[0]!, prevPos[1]!],
			friction, mass, radius,
			flags: {
				selected:          flags & 0x1,
				isAlwaysSimulated: (flags >> 1) & 0x1,
				isStatic:          (flags >> 2) & 0x1,
				material_type:     appearance & 0x1F,
			},
		}, this.particlesView, idx * SIZEOF_Particle);
	}

	updateParticlePos(idx: number, pos: Float32Array) {
		const off = idx * SIZEOF_Particle;
		this.particlesView.setFloat32(off + OFF_PARTICLE_POS,     pos[0]!, true);
		this.particlesView.setFloat32(off + OFF_PARTICLE_POS + 4, pos[1]!, true);
		this.particlesView.setFloat32(off + OFF_PARTICLE_PREV,    pos[0]!, true);
		this.particlesView.setFloat32(off + OFF_PARTICLE_PREV + 4, pos[1]!, true);
	}

	applyImpulse(idx: number, vx: number, vy: number) {
		const off = idx * SIZEOF_Particle;
		// Verlet: modyfikacja prevPos = natychmiastowa zmiana prędkości.
		const px = this.particlesView.getFloat32(off + OFF_PARTICLE_PREV, true);
		const py = this.particlesView.getFloat32(off + OFF_PARTICLE_PREV + 4, true);
		this.particlesView.setFloat32(off + OFF_PARTICLE_PREV,     px - vx, true);
		this.particlesView.setFloat32(off + OFF_PARTICLE_PREV + 4, py - vy, true);
	}

	updateConstraintAnchor(idx: number, x: number, y: number) {
		const off = idx * SIZEOF_Constraint + OFF_CONSTRAINT_EXTRA;
		this.constraintsView.setFloat32(off,     x, true);
		this.constraintsView.setFloat32(off + 4, y, true);
	}

	setObstacle(
		idx: number,
		pos: Float32Array, rotation: number,
		shapeType: number, params: Float32Array,
		appearance: number = 0, flags: number = 0,
	) {
		const objectData = (shapeType & 0xFF) | ((appearance & 0xFF) << 8) | ((flags & 0xFF) << 16);

		serializeObstacle({
			object_data: objectData,
			params: [params[0] ?? 0, params[1] ?? 0, params[2] ?? 0, params[3] ?? 0],
			pos: [pos[0]!, pos[1]!],
			rotation,
		}, this.obstaclesView, idx * SIZEOF_Obstacle);
	}
}
