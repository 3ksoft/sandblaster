import { scope } from "arktype";
import { binary, wgsl, Describe } from "@schema-pop/schema";

export const $ = scope({
	...binary.import(),
	...wgsl.import(),
	Describe:Describe,

	// --- RDZEŃ FIZYKI (Storage Buffers) ---

	Particle: {
		pos: "Describe<vec2f, 'Position relative to (0,0)'>",
		prevPos: "vec2f",
		mass: "Describe<0 < f32 <= 1000,'Particle mass in kg'>",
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
		mpmDrag: "f32",
		buoyancyMethane: "f32",
		buoyancyFlame: "f32",
		flameExpansion: "f32",
		flameBurnout: "f32",
		sdfResolutionX: "u32",
		sdfResolutionY: "u32",
		sdfDirty: "u32",
		pad: "u32",
	},
});

export const gpu = $.export();
