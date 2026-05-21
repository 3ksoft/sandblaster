// Shim re-eksportujący ENGINE constants pod starymi nazwami + CPU-side
// "wide" SimulationParams (zawiera pola które na GPU są w SimulationParams
// I SimulationState; Physics.step rozdziela je do dwóch uniform buforów).

import { ENGINE } from "./physics/Codec";
export type { QueryResult } from "./physics/Codec";

export const MAX_PARTICLES       = ENGINE.MAX_PARTICLES;
export const MAX_CONSTRAINTS     = ENGINE.MAX_CONSTRAINTS;
export const MAX_OBSTACLES       = ENGINE.MAX_OBSTACLES;
export const MAX_QUERIES         = ENGINE.MAX_QUERIES;
export const MAX_COLORS          = ENGINE.MAX_COLORS;
export const MPM_MAX_PARTICLES   = ENGINE.MPM_MAX_PARTICLES;
export const MPM_GRID_RES        = ENGINE.MPM_GRID_RES;
export const MPM_GRID_SIZE       = ENGINE.MPM_GRID_SIZE;
export const MPM_DOMAIN          = ENGINE.MPM_DOMAIN;
export const SDF_WIDTH           = ENGINE.SDF_WIDTH;
export const SDF_HEIGHT          = ENGINE.SDF_HEIGHT;
export const SDF_SIZE            = ENGINE.SDF_SIZE;
export const COLLISION_GRID_SIZE = ENGINE.COLLISION_GRID_SIZE;
export const PARTICLE_STRIDE     = ENGINE.PARTICLE_STRIDE;
export const CONSTRAINT_STRIDE   = ENGINE.CONSTRAINT_STRIDE;

// CPU-side aggregate trzymany w AppEngine. Physics.step() rozbija go na
// SimulationParams (sliderowe) + SimulationState (runtime) przed uploadem.
// Pola bool są CPU-only — sterują dispatchem passów, nie wchodzą do uniforma.
export interface SimulationParams {
	// Sliderowe (idą do SimulationParams uniform)
	dt: number;
	substeps: number;
	gravityY: number;
	constraintIterations: number;
	collisionIterations: number;
	globalDamping: number;
	mpmDamping: number;
	mpmDrag: number;
	terrainOpacity: number;

	// Runtime (idą do SimulationState uniform)
	gravity: [number, number];
	worldBounds: [number, number, number, number];
	domainOffset: [number, number];
	erasePos: [number, number];
	eraseActive: number;
	eraseRadiusSq: number;
	isPaused: number;
	jfaStep: number;
	mpm_dx: number;
	mpm_gridRes: number;
	mpm_invDx: number;
	mpm_numParticles: number;
	numCommands: number;
	numConstraints: number;
	numObstacles: number;
	numQueries: number;
	phase: number;
	sdfDirty: number;
	sdfResolutionX: number;
	sdfResolutionY: number;

	// CPU-only (nie wysyłane do GPU — sterują dispatchem)
	showVelocities: number;
	enableParticleCollisions: number;
	enableEdgeCollisions: number;
}
