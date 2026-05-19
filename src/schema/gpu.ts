import { scope } from "arktype";
import { binary, wgsl } from "@schema-pop/schema";

export const $ = scope({
	...binary.import(),
	...wgsl.import(),

	// --- RDZEŃ FIZYKI (Storage Buffers) ---

	Particle: {
		pos: "vec2f",
		prevPos: "vec2f",
		mass: "f32",
		friction: "f32",
		radius: "f32",
		object_data: "u32",
	},

	Constraint: {
		idxA: "i32",
		idxB: "i32",
		idxC: "i32",
		cType_color: "u32",
		restValue: "f32",
		compliance: "f32",
		extra: "vec2f",
		lambda: "f32",
		breakThreshold: "f32",
	},

	Obstacle: {
		pos: "vec2f",
		rotation: "f32",
		object_data: "u32",
		params: "vec4f",
	},

	MpmParticle: {
		pos: "vec2f",
		vel: "vec2f",
		C0: "vec2f",
		C1: "vec2f",
		F0: "vec2f",
		F1: "vec2f",
		mass: "f32",
		volume: "f32",
		type_mat: "u32",
		J: "f32",
		color: "u32",
		bulkModulus: "f32",
		gamma: "f32",
	},

	CommandType:
		"'ADD_PARTICLE' | 'MOVE_PARTICLE' | 'SET_CONSTRAINT' | 'REM_PARTICLE' | 'REM_CONSTRAINT' | 'SET_OBSTACLE' | 'APPLY_IMPULSE' | 'SPAWN_MPM' | 'UPDATE_ANCHOR'",

	ParticleCommand: {
		cmdType:
			"'ADD_PARTICLE' | 'MOVE_PARTICLE' | 'REM_PARTICLE' | 'APPLY_IMPULSE'",
		index: "u32",
		pos: "vec2f",
		prevPos: "vec2f",
		mass: "f32",
		friction: "f32",
		radius: "f32",
		metadata: "u32",
	},

	ConstraintCommand: {
		cmdType: "'SET_CONSTRAINT' | 'REM_CONSTRAINT' | 'UPDATE_ANCHOR'",
		index: "u32",
		idxA: "i32",
		idxB: "i32",
		idxC: "i32",
		type_color: "u32",
		restValue: "f32",
		compliance: "f32",
		extra: "vec2f",
		breakThreshold: "f32",
	},

	ObstacleCommand: {
		cmdType: "'SET_OBSTACLE'",
		index: "u32",
		pos: "vec2f",
		rotation: "f32",
		meta: "u32",
		params: "vec4f",
	},

	MpmCommand: {
		cmdType: "'SPAWN_MPM'",
		index: "u32",
		pos: "vec2f",
		mass: "f32",
		bulkModulus: "f32",
		gamma: "f32",
		volume: "f32",
		type_mat: "u32",
		color: "u32",
	},

	Command: "ParticleCommand | ConstraintCommand | ObstacleCommand | MpmCommand",

	// --- SYSTEM ZAPYTAŃ (Queries) ---

	Query: {
		qType: "u32",
		mask: "u32",
		origin: "vec2f",
		dir_or_radius: "vec2f",
		maxDist: "f32",
	},

	QueryResult: {
		count: "u32",
		hitType: "u32",
		hitIdx: "i32",
		distance: "f32",
		hitPos: "vec2f",
		hitNormal: "vec2f",
		hits: "i32[] == 16",
	},

	// --- PARAMETRY GLOBALNE (Uniform) ---

	SimulationParams: {
		dt: "f32",
		substeps: "u32",
		gravity: "vec2f",
		worldBounds: "vec4f",
		collisionIterations: "u32",
		numObstacles: "u32",
		isPaused: "u32",
		phase: "u32",
		numCommands: "u32",
		domainOffset: "vec2f",
		numQueries: "u32",
		mpm_dx: "f32",
		mpm_invDx: "f32",
		mpm_gridRes: "u32",
		mpm_numParticles: "u32",
		eraseActive: "u32",
		eraseRadiusSq: "f32",
		erasePos: "vec2f",
		mpm_damping: "f32",
		numConstraints: "u32",
		globalDamping: "f32",
		enableParticleCollisions: "u32",
		enableEdgeCollisions: "u32",
	},
});

export const gpu = $.export();
