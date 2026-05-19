import { $ } from "../schema/gpu";

export const {
	Particle,
	Constraint,
	Obstacle,
	MpmParticle,
	CommandType,
	ParticleCommand,
	ConstraintCommand,
	ObstacleCommand,
	MpmCommand,
	Command,
	Query,
	QueryResult,
	SimulationParams,
} = $.export();

export type Particle = typeof Particle.infer;
export type Constraint = typeof Constraint.infer;
export type Obstacle = typeof Obstacle.infer;
export type MpmParticle = typeof MpmParticle.infer;
export type CommandType = typeof CommandType.infer;
export type ParticleCommand = typeof ParticleCommand.infer;
export type ConstraintCommand = typeof ConstraintCommand.infer;
export type ObstacleCommand = typeof ObstacleCommand.infer;
export type MpmCommand = typeof MpmCommand.infer;
export type Command = typeof Command.infer;
export type Query = typeof Query.infer;
export type QueryResult = typeof QueryResult.infer;
export type SimulationParams = typeof SimulationParams.infer;

export type CommandTag = "ConstraintCommand" | "MpmCommand" | "ObstacleCommand" | "ParticleCommand";
