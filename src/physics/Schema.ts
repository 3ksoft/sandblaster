import { $ } from "../schema/gpu";

export const {
	Particle,
	Constraint,
	Obstacle,
	MpmParticle,
	Query,
	QueryResult,
	SimulationParams,
} = $.export();

export type Particle = typeof Particle.infer;
export type Constraint = typeof Constraint.infer;
export type Obstacle = typeof Obstacle.infer;
export type MpmParticle = typeof MpmParticle.infer;
export type Query = typeof Query.infer;
export type QueryResult = typeof QueryResult.infer;
export type SimulationParams = typeof SimulationParams.infer;
