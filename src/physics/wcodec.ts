export interface MpmGridNode {
	mass_gas: number[];
	mass_liquid: number[];
	velX_gas: number[];
	velX_liquid: number[];
	velY_gas: number[];
	velY_liquid: number[];
}

export function deserializeMpmGridNode(view: DataView, offset: number): MpmGridNode {
	return {
		mass_gas: view.getUint32(offset + 0, true),
		mass_liquid: view.getUint32(offset + 4, true),
		velX_gas: view.getUint32(offset + 8, true),
		velX_liquid: view.getUint32(offset + 12, true),
		velY_gas: view.getUint32(offset + 16, true),
		velY_liquid: view.getUint32(offset + 20, true),
	};
}

export function serializeMpmGridNode(val: MpmGridNode, view: DataView, offset: number): void {
	view.setUint32(offset + 0, val.mass_gas, true);
	view.setUint32(offset + 4, val.mass_liquid, true);
	view.setUint32(offset + 8, val.velX_gas, true);
	view.setUint32(offset + 12, val.velX_liquid, true);
	view.setUint32(offset + 16, val.velY_gas, true);
	view.setUint32(offset + 20, val.velY_liquid, true);
}

export interface ParticleFlags {
	isAlwaysSimulated: boolean;
	isStatic: boolean;
	material_type: number;
	selected: boolean;
}

export function deserializeParticleFlags(view: DataView, offset: number): ParticleFlags {
	return {
		isAlwaysSimulated: ((view.getUint32(offset + 0, true) >> 0) & 1) !== 0,
		isStatic: ((view.getUint32(offset + 0, true) >> 1) & 1) !== 0,
		material_type: ((view.getUint32(offset + 0, true) >> 2) & 31),
		selected: ((view.getUint32(offset + 0, true) >> 7) & 1) !== 0,
	};
}

export function serializeParticleFlags(val: ParticleFlags, view: DataView, offset: number): void {
	{ let _b0 = 0u; _b0 |= (((val.isAlwaysSimulated ? 1 : 0) & 1) << 0); _b0 |= (((val.isStatic ? 1 : 0) & 1) << 1); _b0 |= ((val.material_type & 31) << 2); _b0 |= (((val.selected ? 1 : 0) & 1) << 7); view.setUint32(offset + 0, _b0, true); }
}

export interface Particle {
	pos: number[];
	prevPos: number[];
	friction: number[];
	mass: number[];
	radius: number[];
	flags: ParticleFlags;
}

export function deserializeParticle(view: DataView, offset: number): Particle {
	return {
		pos: [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true)],
		prevPos: [view.getFloat32(offset + 8 + (0 * 4), true), view.getFloat32(offset + 8 + (1 * 4), true)],
		friction: view.getFloat32(offset + 16, true),
		mass: view.getFloat32(offset + 20, true),
		radius: view.getFloat32(offset + 24, true),
		flags: deserializeParticleFlags(view, offset + 28),
	};
}

export function serializeParticle(val: Particle, view: DataView, offset: number): void {
	{ view.setFloat32(offset + 0 + (0 * 4), val.pos[i]!, true); view.setFloat32(offset + 0 + (1 * 4), val.pos[i]!, true); }
	{ view.setFloat32(offset + 8 + (0 * 4), val.prevPos[i]!, true); view.setFloat32(offset + 8 + (1 * 4), val.prevPos[i]!, true); }
	view.setFloat32(offset + 16, val.friction, true);
	view.setFloat32(offset + 20, val.mass, true);
	view.setFloat32(offset + 24, val.radius, true);
	serializeParticleFlags(val.flags, view, offset + 28);
}

export interface Constraint {
	extra: number[];
	breakThreshold: number[];
	cType_color: number[];
	compliance: number[];
	idxA: number[];
	idxB: number[];
	idxC: number[];
	lambda: number[];
	restValue: number[];
}

export function deserializeConstraint(view: DataView, offset: number): Constraint {
	return {
		extra: [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true)],
		breakThreshold: view.getFloat32(offset + 8, true),
		cType_color: view.getUint32(offset + 12, true),
		compliance: view.getFloat32(offset + 16, true),
		idxA: view.getInt32(offset + 20, true),
		idxB: view.getInt32(offset + 24, true),
		idxC: view.getInt32(offset + 28, true),
		lambda: view.getFloat32(offset + 32, true),
		restValue: view.getFloat32(offset + 36, true),
	};
}

export function serializeConstraint(val: Constraint, view: DataView, offset: number): void {
	{ view.setFloat32(offset + 0 + (0 * 4), val.extra[i]!, true); view.setFloat32(offset + 0 + (1 * 4), val.extra[i]!, true); }
	view.setFloat32(offset + 8, val.breakThreshold, true);
	view.setUint32(offset + 12, val.cType_color, true);
	view.setFloat32(offset + 16, val.compliance, true);
	view.setInt32(offset + 20, val.idxA, true);
	view.setInt32(offset + 24, val.idxB, true);
	view.setInt32(offset + 28, val.idxC, true);
	view.setFloat32(offset + 32, val.lambda, true);
	view.setFloat32(offset + 36, val.restValue, true);
}

export interface Obstacle {
	params: number[];
	pos: number[];
	object_data: number[];
	rotation: number[];
}

export function deserializeObstacle(view: DataView, offset: number): Obstacle {
	return {
		params: [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true), view.getFloat32(offset + 0 + (2 * 4), true), view.getFloat32(offset + 0 + (3 * 4), true)],
		pos: [view.getFloat32(offset + 16 + (0 * 4), true), view.getFloat32(offset + 16 + (1 * 4), true)],
		object_data: view.getUint32(offset + 24, true),
		rotation: view.getFloat32(offset + 28, true),
	};
}

export function serializeObstacle(val: Obstacle, view: DataView, offset: number): void {
	{ view.setFloat32(offset + 0 + (0 * 4), val.params[i]!, true); view.setFloat32(offset + 0 + (1 * 4), val.params[i]!, true); view.setFloat32(offset + 0 + (2 * 4), val.params[i]!, true); view.setFloat32(offset + 0 + (3 * 4), val.params[i]!, true); }
	{ view.setFloat32(offset + 16 + (0 * 4), val.pos[i]!, true); view.setFloat32(offset + 16 + (1 * 4), val.pos[i]!, true); }
	view.setUint32(offset + 24, val.object_data, true);
	view.setFloat32(offset + 28, val.rotation, true);
}

export interface MpmParticle {
	C0: number[];
	C1: number[];
	F0: number[];
	F1: number[];
	pos: number[];
	vel: number[];
	J: number[];
	color: number[];
	mass: number[];
	type_mat: number[];
	volume: number[];
}

export function deserializeMpmParticle(view: DataView, offset: number): MpmParticle {
	return {
		C0: [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true)],
		C1: [view.getFloat32(offset + 8 + (0 * 4), true), view.getFloat32(offset + 8 + (1 * 4), true)],
		F0: [view.getFloat32(offset + 16 + (0 * 4), true), view.getFloat32(offset + 16 + (1 * 4), true)],
		F1: [view.getFloat32(offset + 24 + (0 * 4), true), view.getFloat32(offset + 24 + (1 * 4), true)],
		pos: [view.getFloat32(offset + 32 + (0 * 4), true), view.getFloat32(offset + 32 + (1 * 4), true)],
		vel: [view.getFloat32(offset + 40 + (0 * 4), true), view.getFloat32(offset + 40 + (1 * 4), true)],
		J: view.getFloat32(offset + 48, true),
		color: view.getUint32(offset + 52, true),
		mass: view.getFloat32(offset + 56, true),
		type_mat: view.getUint32(offset + 60, true),
		volume: view.getFloat32(offset + 64, true),
	};
}

export function serializeMpmParticle(val: MpmParticle, view: DataView, offset: number): void {
	{ view.setFloat32(offset + 0 + (0 * 4), val.C0[i]!, true); view.setFloat32(offset + 0 + (1 * 4), val.C0[i]!, true); }
	{ view.setFloat32(offset + 8 + (0 * 4), val.C1[i]!, true); view.setFloat32(offset + 8 + (1 * 4), val.C1[i]!, true); }
	{ view.setFloat32(offset + 16 + (0 * 4), val.F0[i]!, true); view.setFloat32(offset + 16 + (1 * 4), val.F0[i]!, true); }
	{ view.setFloat32(offset + 24 + (0 * 4), val.F1[i]!, true); view.setFloat32(offset + 24 + (1 * 4), val.F1[i]!, true); }
	{ view.setFloat32(offset + 32 + (0 * 4), val.pos[i]!, true); view.setFloat32(offset + 32 + (1 * 4), val.pos[i]!, true); }
	{ view.setFloat32(offset + 40 + (0 * 4), val.vel[i]!, true); view.setFloat32(offset + 40 + (1 * 4), val.vel[i]!, true); }
	view.setFloat32(offset + 48, val.J, true);
	view.setUint32(offset + 52, val.color, true);
	view.setFloat32(offset + 56, val.mass, true);
	view.setUint32(offset + 60, val.type_mat, true);
	view.setFloat32(offset + 64, val.volume, true);
}

export interface MpmMaterial {
	bulkModulus: number[];
	buoyancy: number[];
	compressionBuoyancyCoeff: number[];
	flameBurnout: number[];
	flameExpansion: number[];
	gamma: number[];
	massLossRate: number[];
	negativePressureScale: number[];
	pressureMultMax: number[];
	smokeColor: number[];
	volumeExpansionRate: number[];
}

export function deserializeMpmMaterial(view: DataView, offset: number): MpmMaterial {
	return {
		bulkModulus: view.getFloat32(offset + 0, true),
		buoyancy: view.getFloat32(offset + 4, true),
		compressionBuoyancyCoeff: view.getFloat32(offset + 8, true),
		flameBurnout: view.getFloat32(offset + 12, true),
		flameExpansion: view.getFloat32(offset + 16, true),
		gamma: view.getFloat32(offset + 20, true),
		massLossRate: view.getFloat32(offset + 24, true),
		negativePressureScale: view.getFloat32(offset + 28, true),
		pressureMultMax: view.getFloat32(offset + 32, true),
		smokeColor: view.getUint32(offset + 36, true),
		volumeExpansionRate: view.getFloat32(offset + 40, true),
	};
}

export function serializeMpmMaterial(val: MpmMaterial, view: DataView, offset: number): void {
	view.setFloat32(offset + 0, val.bulkModulus, true);
	view.setFloat32(offset + 4, val.buoyancy, true);
	view.setFloat32(offset + 8, val.compressionBuoyancyCoeff, true);
	view.setFloat32(offset + 12, val.flameBurnout, true);
	view.setFloat32(offset + 16, val.flameExpansion, true);
	view.setFloat32(offset + 20, val.gamma, true);
	view.setFloat32(offset + 24, val.massLossRate, true);
	view.setFloat32(offset + 28, val.negativePressureScale, true);
	view.setFloat32(offset + 32, val.pressureMultMax, true);
	view.setUint32(offset + 36, val.smokeColor, true);
	view.setFloat32(offset + 40, val.volumeExpansionRate, true);
}

export interface Query {
	dir_or_radius: number[];
	origin: number[];
	mask: number[];
	maxDist: number[];
	qType: number[];
}

export function deserializeQuery(view: DataView, offset: number): Query {
	return {
		dir_or_radius: [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true)],
		origin: [view.getFloat32(offset + 8 + (0 * 4), true), view.getFloat32(offset + 8 + (1 * 4), true)],
		mask: view.getUint32(offset + 16, true),
		maxDist: view.getFloat32(offset + 20, true),
		qType: view.getUint32(offset + 24, true),
	};
}

export function serializeQuery(val: Query, view: DataView, offset: number): void {
	{ view.setFloat32(offset + 0 + (0 * 4), val.dir_or_radius[i]!, true); view.setFloat32(offset + 0 + (1 * 4), val.dir_or_radius[i]!, true); }
	{ view.setFloat32(offset + 8 + (0 * 4), val.origin[i]!, true); view.setFloat32(offset + 8 + (1 * 4), val.origin[i]!, true); }
	view.setUint32(offset + 16, val.mask, true);
	view.setFloat32(offset + 20, val.maxDist, true);
	view.setUint32(offset + 24, val.qType, true);
}

export interface QueryResult {
	hitNormal: number[];
	hitPos: number[];
	count: number[];
	distance: number[];
	hitIdx: number[];
	hitType: number[];
	hits: number[];
}

export function deserializeQueryResult(view: DataView, offset: number): QueryResult {
	return {
		hitNormal: [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true)],
		hitPos: [view.getFloat32(offset + 8 + (0 * 4), true), view.getFloat32(offset + 8 + (1 * 4), true)],
		count: view.getUint32(offset + 16, true),
		distance: view.getFloat32(offset + 20, true),
		hitIdx: view.getInt32(offset + 24, true),
		hitType: view.getUint32(offset + 28, true),
		hits: [view.getInt32(offset + 32 + (0 * 4), true), view.getInt32(offset + 32 + (1 * 4), true), view.getInt32(offset + 32 + (2 * 4), true), view.getInt32(offset + 32 + (3 * 4), true), view.getInt32(offset + 32 + (4 * 4), true), view.getInt32(offset + 32 + (5 * 4), true), view.getInt32(offset + 32 + (6 * 4), true), view.getInt32(offset + 32 + (7 * 4), true), view.getInt32(offset + 32 + (8 * 4), true), view.getInt32(offset + 32 + (9 * 4), true), view.getInt32(offset + 32 + (10 * 4), true), view.getInt32(offset + 32 + (11 * 4), true), view.getInt32(offset + 32 + (12 * 4), true), view.getInt32(offset + 32 + (13 * 4), true), view.getInt32(offset + 32 + (14 * 4), true), view.getInt32(offset + 32 + (15 * 4), true)],
	};
}

export function serializeQueryResult(val: QueryResult, view: DataView, offset: number): void {
	{ view.setFloat32(offset + 0 + (0 * 4), val.hitNormal[i]!, true); view.setFloat32(offset + 0 + (1 * 4), val.hitNormal[i]!, true); }
	{ view.setFloat32(offset + 8 + (0 * 4), val.hitPos[i]!, true); view.setFloat32(offset + 8 + (1 * 4), val.hitPos[i]!, true); }
	view.setUint32(offset + 16, val.count, true);
	view.setFloat32(offset + 20, val.distance, true);
	view.setInt32(offset + 24, val.hitIdx, true);
	view.setUint32(offset + 28, val.hitType, true);
	{ view.setInt32(offset + 32 + (0 * 4), val.hits[i]!, true); view.setInt32(offset + 32 + (1 * 4), val.hits[i]!, true); view.setInt32(offset + 32 + (2 * 4), val.hits[i]!, true); view.setInt32(offset + 32 + (3 * 4), val.hits[i]!, true); view.setInt32(offset + 32 + (4 * 4), val.hits[i]!, true); view.setInt32(offset + 32 + (5 * 4), val.hits[i]!, true); view.setInt32(offset + 32 + (6 * 4), val.hits[i]!, true); view.setInt32(offset + 32 + (7 * 4), val.hits[i]!, true); view.setInt32(offset + 32 + (8 * 4), val.hits[i]!, true); view.setInt32(offset + 32 + (9 * 4), val.hits[i]!, true); view.setInt32(offset + 32 + (10 * 4), val.hits[i]!, true); view.setInt32(offset + 32 + (11 * 4), val.hits[i]!, true); view.setInt32(offset + 32 + (12 * 4), val.hits[i]!, true); view.setInt32(offset + 32 + (13 * 4), val.hits[i]!, true); view.setInt32(offset + 32 + (14 * 4), val.hits[i]!, true); view.setInt32(offset + 32 + (15 * 4), val.hits[i]!, true); }
}

export interface SimulationParams {
	collisionIterations: number[];
	constraintIterations: number[];
	dt: number[];
	globalDamping: number[];
	gravityY: number[];
	mpmDamping: number[];
	mpmDrag: number[];
	substeps: number[];
	terrainOpacity: number[];
	enableEdgeCollisions: boolean;
	enableParticleCollisions: boolean;
	showVelocities: boolean;
}

export function deserializeSimulationParams(view: DataView, offset: number): SimulationParams {
	return {
		collisionIterations: view.getUint32(offset + 0, true),
		constraintIterations: view.getUint32(offset + 4, true),
		dt: view.getFloat32(offset + 8, true),
		globalDamping: view.getFloat32(offset + 12, true),
		gravityY: view.getFloat32(offset + 16, true),
		mpmDamping: view.getFloat32(offset + 20, true),
		mpmDrag: view.getFloat32(offset + 24, true),
		substeps: view.getUint32(offset + 28, true),
		terrainOpacity: view.getFloat32(offset + 32, true),
		enableEdgeCollisions: (view.getUint32(offset + 36, true) !== 0),
		enableParticleCollisions: (view.getUint32(offset + 37, true) !== 0),
		showVelocities: (view.getUint32(offset + 38, true) !== 0),
	};
}

export function serializeSimulationParams(val: SimulationParams, view: DataView, offset: number): void {
	view.setUint32(offset + 0, val.collisionIterations, true);
	view.setUint32(offset + 4, val.constraintIterations, true);
	view.setFloat32(offset + 8, val.dt, true);
	view.setFloat32(offset + 12, val.globalDamping, true);
	view.setFloat32(offset + 16, val.gravityY, true);
	view.setFloat32(offset + 20, val.mpmDamping, true);
	view.setFloat32(offset + 24, val.mpmDrag, true);
	view.setUint32(offset + 28, val.substeps, true);
	view.setFloat32(offset + 32, val.terrainOpacity, true);
	view.setUint32(offset + 36, (val.enableEdgeCollisions ? 1 : 0), true);
	view.setUint32(offset + 37, (val.enableParticleCollisions ? 1 : 0), true);
	view.setUint32(offset + 38, (val.showVelocities ? 1 : 0), true);
}

export interface SimulationState {
	worldBounds: number[];
	domainOffset: number[];
	erasePos: number[];
	gravity: number[];
	eraseActive: number[];
	eraseRadiusSq: number[];
	isPaused: number[];
	jfaStep: number[];
	mpm_dx: number[];
	mpm_gridRes: number[];
	mpm_invDx: number[];
	mpm_numParticles: number[];
	numCommands: number[];
	numConstraints: number[];
	numObstacles: number[];
	numQueries: number[];
	phase: number[];
	sdfDirty: number[];
	sdfResolutionX: number[];
	sdfResolutionY: number[];
}

export function deserializeSimulationState(view: DataView, offset: number): SimulationState {
	return {
		worldBounds: [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true), view.getFloat32(offset + 0 + (2 * 4), true), view.getFloat32(offset + 0 + (3 * 4), true)],
		domainOffset: [view.getFloat32(offset + 16 + (0 * 4), true), view.getFloat32(offset + 16 + (1 * 4), true)],
		erasePos: [view.getFloat32(offset + 24 + (0 * 4), true), view.getFloat32(offset + 24 + (1 * 4), true)],
		gravity: [view.getFloat32(offset + 32 + (0 * 4), true), view.getFloat32(offset + 32 + (1 * 4), true)],
		eraseActive: view.getUint32(offset + 40, true),
		eraseRadiusSq: view.getFloat32(offset + 44, true),
		isPaused: view.getUint32(offset + 48, true),
		jfaStep: view.getUint32(offset + 52, true),
		mpm_dx: view.getFloat32(offset + 56, true),
		mpm_gridRes: view.getUint32(offset + 60, true),
		mpm_invDx: view.getFloat32(offset + 64, true),
		mpm_numParticles: view.getUint32(offset + 68, true),
		numCommands: view.getUint32(offset + 72, true),
		numConstraints: view.getUint32(offset + 76, true),
		numObstacles: view.getUint32(offset + 80, true),
		numQueries: view.getUint32(offset + 84, true),
		phase: view.getUint32(offset + 88, true),
		sdfDirty: view.getUint32(offset + 92, true),
		sdfResolutionX: view.getUint32(offset + 96, true),
		sdfResolutionY: view.getUint32(offset + 100, true),
	};
}

export function serializeSimulationState(val: SimulationState, view: DataView, offset: number): void {
	{ view.setFloat32(offset + 0 + (0 * 4), val.worldBounds[i]!, true); view.setFloat32(offset + 0 + (1 * 4), val.worldBounds[i]!, true); view.setFloat32(offset + 0 + (2 * 4), val.worldBounds[i]!, true); view.setFloat32(offset + 0 + (3 * 4), val.worldBounds[i]!, true); }
	{ view.setFloat32(offset + 16 + (0 * 4), val.domainOffset[i]!, true); view.setFloat32(offset + 16 + (1 * 4), val.domainOffset[i]!, true); }
	{ view.setFloat32(offset + 24 + (0 * 4), val.erasePos[i]!, true); view.setFloat32(offset + 24 + (1 * 4), val.erasePos[i]!, true); }
	{ view.setFloat32(offset + 32 + (0 * 4), val.gravity[i]!, true); view.setFloat32(offset + 32 + (1 * 4), val.gravity[i]!, true); }
	view.setUint32(offset + 40, val.eraseActive, true);
	view.setFloat32(offset + 44, val.eraseRadiusSq, true);
	view.setUint32(offset + 48, val.isPaused, true);
	view.setUint32(offset + 52, val.jfaStep, true);
	view.setFloat32(offset + 56, val.mpm_dx, true);
	view.setUint32(offset + 60, val.mpm_gridRes, true);
	view.setFloat32(offset + 64, val.mpm_invDx, true);
	view.setUint32(offset + 68, val.mpm_numParticles, true);
	view.setUint32(offset + 72, val.numCommands, true);
	view.setUint32(offset + 76, val.numConstraints, true);
	view.setUint32(offset + 80, val.numObstacles, true);
	view.setUint32(offset + 84, val.numQueries, true);
	view.setUint32(offset + 88, val.phase, true);
	view.setUint32(offset + 92, val.sdfDirty, true);
	view.setUint32(offset + 96, val.sdfResolutionX, true);
	view.setUint32(offset + 100, val.sdfResolutionY, true);
}

