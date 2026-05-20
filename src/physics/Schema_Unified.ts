import { $ } from "../schema/gpu_unified";

export const {
	UnifiedParticle,
	UnifiedConstraint,
	UnifiedObstacle,
	UnifiedMpmParticle,
	GridCell,
	Query,
	QueryResult,
	UnifiedSimulationParams,
} = $.export();

export type UnifiedParticle = typeof UnifiedParticle.infer;
export type UnifiedConstraint = typeof UnifiedConstraint.infer;
export type UnifiedObstacle = typeof UnifiedObstacle.infer;
export type UnifiedMpmParticle = typeof UnifiedMpmParticle.infer;
export type GridCell = typeof GridCell.infer;
export type Query = typeof Query.infer;
export type QueryResult = typeof QueryResult.infer;
export type UnifiedSimulationParams = typeof UnifiedSimulationParams.infer;
