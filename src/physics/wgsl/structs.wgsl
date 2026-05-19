struct Particle {
	pos: vec2<f32>,
	prevPos: vec2<f32>,
	friction: f32,
	mass: f32,
	object_data: u32,
	radius: f32,
};

struct Constraint {
	extra: vec2<f32>,
	breakThreshold: f32,
	cType_color: u32,
	compliance: f32,
	idxA: i32,
	idxB: i32,
	idxC: i32,
	lambda: f32,
	restValue: f32,
};

struct Obstacle {
	params: vec4<f32>,
	pos: vec2<f32>,
	object_data: u32,
	rotation: f32,
};

struct MpmParticle {
	C0: vec2<f32>,
	C1: vec2<f32>,
	F0: vec2<f32>,
	F1: vec2<f32>,
	pos: vec2<f32>,
	vel: vec2<f32>,
	J: f32,
	bulkModulus: f32,
	color: u32,
	gamma: f32,
	mass: f32,
	type_mat: u32,
	volume: f32,
	_pad_volume: u32,
};

struct Query {
	dir_or_radius: vec2<f32>,
	origin: vec2<f32>,
	mask: u32,
	maxDist: f32,
	qType: u32,
	_pad_qType: u32,
};

struct QueryResult {
	hitNormal: vec2<f32>,
	hitPos: vec2<f32>,
	count: u32,
	distance: f32,
	hitIdx: i32,
	hitType: u32,
	hits: array<i32, 16>,
};

struct SimulationParams {
	worldBounds: vec4<f32>,
	domainOffset: vec2<f32>,
	erasePos: vec2<f32>,
	gravity: vec2<f32>,
	collisionIterations: u32,
	dt: f32,
	enableEdgeCollisions: u32,
	enableParticleCollisions: u32,
	eraseActive: u32,
	eraseRadiusSq: f32,
	globalDamping: f32,
	isPaused: u32,
	mpm_damping: f32,
	mpm_dx: f32,
	mpm_gridRes: u32,
	mpm_invDx: f32,
	mpm_numParticles: u32,
	numCommands: u32,
	numConstraints: u32,
	numObstacles: u32,
	numQueries: u32,
	phase: u32,
	substeps: u32,
	_pad_substeps: array<u32, 3>,
};

