export const SIZEOF_MpmGridNode = 24;
export const OFFSETS_MpmGridNode = {
	mass_gas: 0,
	mass_liquid: 4,
	velX_gas: 8,
	velX_liquid: 12,
	velY_gas: 16,
	velY_liquid: 20,
} as const;

export const SIZEOF_ParticleFlags = 4;
export const OFFSETS_ParticleFlags = {
	isAlwaysSimulated: 0,
	isStatic: 0,
	material_type: 0,
	selected: 0,
} as const;

export const SIZEOF_Particle = 32;
export const OFFSETS_Particle = {
	pos: 0,
	prevPos: 8,
	friction: 16,
	mass: 20,
	radius: 24,
	flags: 28,
} as const;

export const SIZEOF_Constraint = 40;
export const OFFSETS_Constraint = {
	extra: 0,
	breakThreshold: 8,
	cType_color: 12,
	compliance: 16,
	idxA: 20,
	idxB: 24,
	idxC: 28,
	lambda: 32,
	restValue: 36,
} as const;

export const SIZEOF_Obstacle = 32;
export const OFFSETS_Obstacle = {
	params: 0,
	pos: 16,
	object_data: 24,
	rotation: 28,
} as const;

export const SIZEOF_MpmParticle = 72;
export const OFFSETS_MpmParticle = {
	C0: 0,
	C1: 8,
	F0: 16,
	F1: 24,
	pos: 32,
	vel: 40,
	J: 48,
	color: 52,
	mass: 56,
	type_mat: 60,
	volume: 64,
} as const;

export const SIZEOF_MpmMaterial = 44;
export const OFFSETS_MpmMaterial = {
	bulkModulus: 0,
	buoyancy: 4,
	compressionBuoyancyCoeff: 8,
	flameBurnout: 12,
	flameExpansion: 16,
	gamma: 20,
	massLossRate: 24,
	negativePressureScale: 28,
	pressureMultMax: 32,
	smokeColor: 36,
	volumeExpansionRate: 40,
} as const;

export const SIZEOF_Query = 32;
export const OFFSETS_Query = {
	dir_or_radius: 0,
	origin: 8,
	mask: 16,
	maxDist: 20,
	qType: 24,
} as const;

export const SIZEOF_QueryResult = 96;
export const OFFSETS_QueryResult = {
	hitNormal: 0,
	hitPos: 8,
	count: 16,
	distance: 20,
	hitIdx: 24,
	hitType: 28,
	hits: 32,
} as const;

export const SIZEOF_PhysicsPipeline = 0;

export const SIZEOF_SimulationParams = 40;
export const OFFSETS_SimulationParams = {
	collisionIterations: 0,
	constraintIterations: 4,
	dt: 8,
	globalDamping: 12,
	gravityY: 16,
	mpmDamping: 20,
	mpmDrag: 24,
	substeps: 28,
	terrainOpacity: 32,
	enableEdgeCollisions: 36,
	enableParticleCollisions: 37,
	showVelocities: 38,
} as const;

export const SIZEOF_SimulationState = 112;
export const OFFSETS_SimulationState = {
	worldBounds: 0,
	domainOffset: 16,
	erasePos: 24,
	gravity: 32,
	eraseActive: 40,
	eraseRadiusSq: 44,
	isPaused: 48,
	jfaStep: 52,
	mpm_dx: 56,
	mpm_gridRes: 60,
	mpm_invDx: 64,
	mpm_numParticles: 68,
	numCommands: 72,
	numConstraints: 76,
	numObstacles: 80,
	numQueries: 84,
	phase: 88,
	sdfDirty: 92,
	sdfResolutionX: 96,
	sdfResolutionY: 100,
} as const;

// Runtime WebGPU buffer layout descriptors helper
export const WEBGPU_BUFFER_LAYOUTS = {
	MpmGridNode: {
		size: 24,
		offsets: {
			mass_gas: 0,
			mass_liquid: 4,
			velX_gas: 8,
			velX_liquid: 12,
			velY_gas: 16,
			velY_liquid: 20,
		}
	},
	ParticleFlags: {
		size: 4,
		offsets: {
			isAlwaysSimulated: 0,
			isStatic: 0,
			material_type: 0,
			selected: 0,
		}
	},
	Particle: {
		size: 32,
		offsets: {
			pos: 0,
			prevPos: 8,
			friction: 16,
			mass: 20,
			radius: 24,
			flags: 28,
		}
	},
	Constraint: {
		size: 40,
		offsets: {
			extra: 0,
			breakThreshold: 8,
			cType_color: 12,
			compliance: 16,
			idxA: 20,
			idxB: 24,
			idxC: 28,
			lambda: 32,
			restValue: 36,
		}
	},
	Obstacle: {
		size: 32,
		offsets: {
			params: 0,
			pos: 16,
			object_data: 24,
			rotation: 28,
		}
	},
	MpmParticle: {
		size: 72,
		offsets: {
			C0: 0,
			C1: 8,
			F0: 16,
			F1: 24,
			pos: 32,
			vel: 40,
			J: 48,
			color: 52,
			mass: 56,
			type_mat: 60,
			volume: 64,
		}
	},
	MpmMaterial: {
		size: 44,
		offsets: {
			bulkModulus: 0,
			buoyancy: 4,
			compressionBuoyancyCoeff: 8,
			flameBurnout: 12,
			flameExpansion: 16,
			gamma: 20,
			massLossRate: 24,
			negativePressureScale: 28,
			pressureMultMax: 32,
			smokeColor: 36,
			volumeExpansionRate: 40,
		}
	},
	Query: {
		size: 32,
		offsets: {
			dir_or_radius: 0,
			origin: 8,
			mask: 16,
			maxDist: 20,
			qType: 24,
		}
	},
	QueryResult: {
		size: 96,
		offsets: {
			hitNormal: 0,
			hitPos: 8,
			count: 16,
			distance: 20,
			hitIdx: 24,
			hitType: 28,
			hits: 32,
		}
	},
	SimulationParams: {
		size: 40,
		offsets: {
			collisionIterations: 0,
			constraintIterations: 4,
			dt: 8,
			globalDamping: 12,
			gravityY: 16,
			mpmDamping: 20,
			mpmDrag: 24,
			substeps: 28,
			terrainOpacity: 32,
			enableEdgeCollisions: 36,
			enableParticleCollisions: 37,
			showVelocities: 38,
		}
	},
	SimulationState: {
		size: 112,
		offsets: {
			worldBounds: 0,
			domainOffset: 16,
			erasePos: 24,
			gravity: 32,
			eraseActive: 40,
			eraseRadiusSq: 44,
			isPaused: 48,
			jfaStep: 52,
			mpm_dx: 56,
			mpm_gridRes: 60,
			mpm_invDx: 64,
			mpm_numParticles: 68,
			numCommands: 72,
			numConstraints: 76,
			numObstacles: 80,
			numQueries: 84,
			phase: 88,
			sdfDirty: 92,
			sdfResolutionX: 96,
			sdfResolutionY: 100,
		}
	},
} as const;
