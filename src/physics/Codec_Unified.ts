const __textDecoder = typeof TextDecoder !== "undefined" ? new TextDecoder() : null;
const __textEncoder = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;


export const SIZEOF_UnifiedParticle = 48;
export const SIZEOF_UnifiedConstraint = 40;
export const SIZEOF_UnifiedObstacle = 32;
export const SIZEOF_UnifiedMpmParticle = 88;
export const SIZEOF_GridCell = 64;
export const SIZEOF_Query = 32;
export const SIZEOF_QueryResult = 96;
export const SIZEOF_UnifiedSimulationParams = 192;

export function deserializeUnifiedParticle(view: DataView, offset: number, outObj?: any): UnifiedParticle {
	if (!outObj) {
		return {
			pos: [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true)],
			prevPos: [view.getFloat32(offset + 8 + (0 * 4), true), view.getFloat32(offset + 8 + (1 * 4), true)],
			friction: view.getFloat32(offset + 16, true),
			hardness: view.getFloat32(offset + 20, true),
			mass: view.getFloat32(offset + 24, true),
			moisture: view.getFloat32(offset + 28, true),
			object_data: view.getUint32(offset + 32, true),
			radius: view.getFloat32(offset + 36, true),
			salinity: view.getFloat32(offset + 40, true),
			temperature: view.getFloat32(offset + 44, true),
		} as any;
	}
	outObj.pos = [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true)];
	outObj.prevPos = [view.getFloat32(offset + 8 + (0 * 4), true), view.getFloat32(offset + 8 + (1 * 4), true)];
	outObj.friction = view.getFloat32(offset + 16, true);
	outObj.hardness = view.getFloat32(offset + 20, true);
	outObj.mass = view.getFloat32(offset + 24, true);
	outObj.moisture = view.getFloat32(offset + 28, true);
	outObj.object_data = view.getUint32(offset + 32, true);
	outObj.radius = view.getFloat32(offset + 36, true);
	outObj.salinity = view.getFloat32(offset + 40, true);
	outObj.temperature = view.getFloat32(offset + 44, true);
	return outObj;
}

export function serializeUnifiedParticle(val: UnifiedParticle, view: DataView, offset: number): void {
	{ view.setFloat32(offset + 0 + (0 * 4), val.pos[0]!, true); view.setFloat32(offset + 0 + (1 * 4), val.pos[1]!, true); }
	{ view.setFloat32(offset + 8 + (0 * 4), val.prevPos[0]!, true); view.setFloat32(offset + 8 + (1 * 4), val.prevPos[1]!, true); }
	view.setFloat32(offset + 16, val.friction, true);
	view.setFloat32(offset + 20, val.hardness, true);
	view.setFloat32(offset + 24, val.mass, true);
	view.setFloat32(offset + 28, val.moisture, true);
	view.setUint32(offset + 32, val.object_data, true);
	view.setFloat32(offset + 36, val.radius, true);
	view.setFloat32(offset + 40, val.salinity, true);
	view.setFloat32(offset + 44, val.temperature, true);
}

export function deserializeUnifiedConstraint(view: DataView, offset: number, outObj?: any): UnifiedConstraint {
	if (!outObj) {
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
		} as any;
	}
	outObj.extra = [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true)];
	outObj.breakThreshold = view.getFloat32(offset + 8, true);
	outObj.cType_color = view.getUint32(offset + 12, true);
	outObj.compliance = view.getFloat32(offset + 16, true);
	outObj.idxA = view.getInt32(offset + 20, true);
	outObj.idxB = view.getInt32(offset + 24, true);
	outObj.idxC = view.getInt32(offset + 28, true);
	outObj.lambda = view.getFloat32(offset + 32, true);
	outObj.restValue = view.getFloat32(offset + 36, true);
	return outObj;
}

export function serializeUnifiedConstraint(val: UnifiedConstraint, view: DataView, offset: number): void {
	{ view.setFloat32(offset + 0 + (0 * 4), val.extra[0]!, true); view.setFloat32(offset + 0 + (1 * 4), val.extra[1]!, true); }
	view.setFloat32(offset + 8, val.breakThreshold, true);
	view.setUint32(offset + 12, val.cType_color, true);
	view.setFloat32(offset + 16, val.compliance, true);
	view.setInt32(offset + 20, val.idxA, true);
	view.setInt32(offset + 24, val.idxB, true);
	view.setInt32(offset + 28, val.idxC, true);
	view.setFloat32(offset + 32, val.lambda, true);
	view.setFloat32(offset + 36, val.restValue, true);
}

export function deserializeUnifiedObstacle(view: DataView, offset: number, outObj?: any): UnifiedObstacle {
	if (!outObj) {
		return {
			params: [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true), view.getFloat32(offset + 0 + (2 * 4), true), view.getFloat32(offset + 0 + (3 * 4), true)],
			pos: [view.getFloat32(offset + 16 + (0 * 4), true), view.getFloat32(offset + 16 + (1 * 4), true)],
			object_data: view.getUint32(offset + 24, true),
			rotation: view.getFloat32(offset + 28, true),
		} as any;
	}
	outObj.params = [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true), view.getFloat32(offset + 0 + (2 * 4), true), view.getFloat32(offset + 0 + (3 * 4), true)];
	outObj.pos = [view.getFloat32(offset + 16 + (0 * 4), true), view.getFloat32(offset + 16 + (1 * 4), true)];
	outObj.object_data = view.getUint32(offset + 24, true);
	outObj.rotation = view.getFloat32(offset + 28, true);
	return outObj;
}

export function serializeUnifiedObstacle(val: UnifiedObstacle, view: DataView, offset: number): void {
	{ view.setFloat32(offset + 0 + (0 * 4), val.params[0]!, true); view.setFloat32(offset + 0 + (1 * 4), val.params[1]!, true); view.setFloat32(offset + 0 + (2 * 4), val.params[2]!, true); view.setFloat32(offset + 0 + (3 * 4), val.params[3]!, true); }
	{ view.setFloat32(offset + 16 + (0 * 4), val.pos[0]!, true); view.setFloat32(offset + 16 + (1 * 4), val.pos[1]!, true); }
	view.setUint32(offset + 24, val.object_data, true);
	view.setFloat32(offset + 28, val.rotation, true);
}

export function deserializeUnifiedMpmParticle(view: DataView, offset: number, outObj?: any): UnifiedMpmParticle {
	if (!outObj) {
		return {
			C0: [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true)],
			C1: [view.getFloat32(offset + 8 + (0 * 4), true), view.getFloat32(offset + 8 + (1 * 4), true)],
			F0: [view.getFloat32(offset + 16 + (0 * 4), true), view.getFloat32(offset + 16 + (1 * 4), true)],
			F1: [view.getFloat32(offset + 24 + (0 * 4), true), view.getFloat32(offset + 24 + (1 * 4), true)],
			pos: [view.getFloat32(offset + 32 + (0 * 4), true), view.getFloat32(offset + 32 + (1 * 4), true)],
			vel: [view.getFloat32(offset + 40 + (0 * 4), true), view.getFloat32(offset + 40 + (1 * 4), true)],
			J: view.getFloat32(offset + 48, true),
			bulkModulus: view.getFloat32(offset + 52, true),
			color: view.getUint32(offset + 56, true),
			gamma: view.getFloat32(offset + 60, true),
			mass: view.getFloat32(offset + 64, true),
			salinity: view.getFloat32(offset + 68, true),
			temperature: view.getFloat32(offset + 72, true),
			type_mat: view.getUint32(offset + 76, true),
			volume: view.getFloat32(offset + 80, true),
		} as any;
	}
	outObj.C0 = [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true)];
	outObj.C1 = [view.getFloat32(offset + 8 + (0 * 4), true), view.getFloat32(offset + 8 + (1 * 4), true)];
	outObj.F0 = [view.getFloat32(offset + 16 + (0 * 4), true), view.getFloat32(offset + 16 + (1 * 4), true)];
	outObj.F1 = [view.getFloat32(offset + 24 + (0 * 4), true), view.getFloat32(offset + 24 + (1 * 4), true)];
	outObj.pos = [view.getFloat32(offset + 32 + (0 * 4), true), view.getFloat32(offset + 32 + (1 * 4), true)];
	outObj.vel = [view.getFloat32(offset + 40 + (0 * 4), true), view.getFloat32(offset + 40 + (1 * 4), true)];
	outObj.J = view.getFloat32(offset + 48, true);
	outObj.bulkModulus = view.getFloat32(offset + 52, true);
	outObj.color = view.getUint32(offset + 56, true);
	outObj.gamma = view.getFloat32(offset + 60, true);
	outObj.mass = view.getFloat32(offset + 64, true);
	outObj.salinity = view.getFloat32(offset + 68, true);
	outObj.temperature = view.getFloat32(offset + 72, true);
	outObj.type_mat = view.getUint32(offset + 76, true);
	outObj.volume = view.getFloat32(offset + 80, true);
	return outObj;
}

export function serializeUnifiedMpmParticle(val: UnifiedMpmParticle, view: DataView, offset: number): void {
	{ view.setFloat32(offset + 0 + (0 * 4), val.C0[0]!, true); view.setFloat32(offset + 0 + (1 * 4), val.C0[1]!, true); }
	{ view.setFloat32(offset + 8 + (0 * 4), val.C1[0]!, true); view.setFloat32(offset + 8 + (1 * 4), val.C1[1]!, true); }
	{ view.setFloat32(offset + 16 + (0 * 4), val.F0[0]!, true); view.setFloat32(offset + 16 + (1 * 4), val.F0[1]!, true); }
	{ view.setFloat32(offset + 24 + (0 * 4), val.F1[0]!, true); view.setFloat32(offset + 24 + (1 * 4), val.F1[1]!, true); }
	{ view.setFloat32(offset + 32 + (0 * 4), val.pos[0]!, true); view.setFloat32(offset + 32 + (1 * 4), val.pos[1]!, true); }
	{ view.setFloat32(offset + 40 + (0 * 4), val.vel[0]!, true); view.setFloat32(offset + 40 + (1 * 4), val.vel[1]!, true); }
	view.setFloat32(offset + 48, val.J, true);
	view.setFloat32(offset + 52, val.bulkModulus, true);
	view.setUint32(offset + 56, val.color, true);
	view.setFloat32(offset + 60, val.gamma, true);
	view.setFloat32(offset + 64, val.mass, true);
	view.setFloat32(offset + 68, val.salinity, true);
	view.setFloat32(offset + 72, val.temperature, true);
	view.setUint32(offset + 76, val.type_mat, true);
	view.setFloat32(offset + 80, val.volume, true);
}

export function deserializeGridCell(view: DataView, offset: number, outObj?: any): GridCell {
	if (!outObj) {
		return {
			_pad: view.getFloat32(offset + 0, true),
			ch4: view.getFloat32(offset + 4, true),
			co2: view.getFloat32(offset + 8, true),
			div: view.getFloat32(offset + 12, true),
			gas_density: view.getFloat32(offset + 16, true),
			gas_pressure: view.getFloat32(offset + 20, true),
			gas_u: view.getFloat32(offset + 24, true),
			gas_v: view.getFloat32(offset + 28, true),
			h2o_gas: view.getFloat32(offset + 32, true),
			o2: view.getFloat32(offset + 36, true),
			solid: view.getFloat32(offset + 40, true),
			temperature: view.getFloat32(offset + 44, true),
			water_density: view.getFloat32(offset + 48, true),
			water_pressure: view.getFloat32(offset + 52, true),
			water_u: view.getFloat32(offset + 56, true),
			water_v: view.getFloat32(offset + 60, true),
		} as any;
	}
	outObj._pad = view.getFloat32(offset + 0, true);
	outObj.ch4 = view.getFloat32(offset + 4, true);
	outObj.co2 = view.getFloat32(offset + 8, true);
	outObj.div = view.getFloat32(offset + 12, true);
	outObj.gas_density = view.getFloat32(offset + 16, true);
	outObj.gas_pressure = view.getFloat32(offset + 20, true);
	outObj.gas_u = view.getFloat32(offset + 24, true);
	outObj.gas_v = view.getFloat32(offset + 28, true);
	outObj.h2o_gas = view.getFloat32(offset + 32, true);
	outObj.o2 = view.getFloat32(offset + 36, true);
	outObj.solid = view.getFloat32(offset + 40, true);
	outObj.temperature = view.getFloat32(offset + 44, true);
	outObj.water_density = view.getFloat32(offset + 48, true);
	outObj.water_pressure = view.getFloat32(offset + 52, true);
	outObj.water_u = view.getFloat32(offset + 56, true);
	outObj.water_v = view.getFloat32(offset + 60, true);
	return outObj;
}

export function serializeGridCell(val: GridCell, view: DataView, offset: number): void {
	view.setFloat32(offset + 0, val._pad, true);
	view.setFloat32(offset + 4, val.ch4, true);
	view.setFloat32(offset + 8, val.co2, true);
	view.setFloat32(offset + 12, val.div, true);
	view.setFloat32(offset + 16, val.gas_density, true);
	view.setFloat32(offset + 20, val.gas_pressure, true);
	view.setFloat32(offset + 24, val.gas_u, true);
	view.setFloat32(offset + 28, val.gas_v, true);
	view.setFloat32(offset + 32, val.h2o_gas, true);
	view.setFloat32(offset + 36, val.o2, true);
	view.setFloat32(offset + 40, val.solid, true);
	view.setFloat32(offset + 44, val.temperature, true);
	view.setFloat32(offset + 48, val.water_density, true);
	view.setFloat32(offset + 52, val.water_pressure, true);
	view.setFloat32(offset + 56, val.water_u, true);
	view.setFloat32(offset + 60, val.water_v, true);
}

export function deserializeQuery(view: DataView, offset: number, outObj?: any): Query {
	if (!outObj) {
		return {
			dir_or_radius: [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true)],
			origin: [view.getFloat32(offset + 8 + (0 * 4), true), view.getFloat32(offset + 8 + (1 * 4), true)],
			mask: view.getUint32(offset + 16, true),
			maxDist: view.getFloat32(offset + 20, true),
			qType: view.getUint32(offset + 24, true),
		} as any;
	}
	outObj.dir_or_radius = [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true)];
	outObj.origin = [view.getFloat32(offset + 8 + (0 * 4), true), view.getFloat32(offset + 8 + (1 * 4), true)];
	outObj.mask = view.getUint32(offset + 16, true);
	outObj.maxDist = view.getFloat32(offset + 20, true);
	outObj.qType = view.getUint32(offset + 24, true);
	return outObj;
}

export function serializeQuery(val: Query, view: DataView, offset: number): void {
	{ view.setFloat32(offset + 0 + (0 * 4), val.dir_or_radius[0]!, true); view.setFloat32(offset + 0 + (1 * 4), val.dir_or_radius[1]!, true); }
	{ view.setFloat32(offset + 8 + (0 * 4), val.origin[0]!, true); view.setFloat32(offset + 8 + (1 * 4), val.origin[1]!, true); }
	view.setUint32(offset + 16, val.mask, true);
	view.setFloat32(offset + 20, val.maxDist, true);
	view.setUint32(offset + 24, val.qType, true);
}

export function deserializeQueryResult(view: DataView, offset: number, outObj?: any): QueryResult {
	if (!outObj) {
		return {
			hitNormal: [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true)],
			hitPos: [view.getFloat32(offset + 8 + (0 * 4), true), view.getFloat32(offset + 8 + (1 * 4), true)],
			count: view.getUint32(offset + 16, true),
			distance: view.getFloat32(offset + 20, true),
			hitIdx: view.getInt32(offset + 24, true),
			hitType: view.getUint32(offset + 28, true),
			hits: [view.getInt32(offset + 32 + (0 * 4), true), view.getInt32(offset + 32 + (1 * 4), true), view.getInt32(offset + 32 + (2 * 4), true), view.getInt32(offset + 32 + (3 * 4), true), view.getInt32(offset + 32 + (4 * 4), true), view.getInt32(offset + 32 + (5 * 4), true), view.getInt32(offset + 32 + (6 * 4), true), view.getInt32(offset + 32 + (7 * 4), true), view.getInt32(offset + 32 + (8 * 4), true), view.getInt32(offset + 32 + (9 * 4), true), view.getInt32(offset + 32 + (10 * 4), true), view.getInt32(offset + 32 + (11 * 4), true), view.getInt32(offset + 32 + (12 * 4), true), view.getInt32(offset + 32 + (13 * 4), true), view.getInt32(offset + 32 + (14 * 4), true), view.getInt32(offset + 32 + (15 * 4), true)],
		} as any;
	}
	outObj.hitNormal = [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true)];
	outObj.hitPos = [view.getFloat32(offset + 8 + (0 * 4), true), view.getFloat32(offset + 8 + (1 * 4), true)];
	outObj.count = view.getUint32(offset + 16, true);
	outObj.distance = view.getFloat32(offset + 20, true);
	outObj.hitIdx = view.getInt32(offset + 24, true);
	outObj.hitType = view.getUint32(offset + 28, true);
	outObj.hits = [view.getInt32(offset + 32 + (0 * 4), true), view.getInt32(offset + 32 + (1 * 4), true), view.getInt32(offset + 32 + (2 * 4), true), view.getInt32(offset + 32 + (3 * 4), true), view.getInt32(offset + 32 + (4 * 4), true), view.getInt32(offset + 32 + (5 * 4), true), view.getInt32(offset + 32 + (6 * 4), true), view.getInt32(offset + 32 + (7 * 4), true), view.getInt32(offset + 32 + (8 * 4), true), view.getInt32(offset + 32 + (9 * 4), true), view.getInt32(offset + 32 + (10 * 4), true), view.getInt32(offset + 32 + (11 * 4), true), view.getInt32(offset + 32 + (12 * 4), true), view.getInt32(offset + 32 + (13 * 4), true), view.getInt32(offset + 32 + (14 * 4), true), view.getInt32(offset + 32 + (15 * 4), true)];
	return outObj;
}

export function serializeQueryResult(val: QueryResult, view: DataView, offset: number): void {
	{ view.setFloat32(offset + 0 + (0 * 4), val.hitNormal[0]!, true); view.setFloat32(offset + 0 + (1 * 4), val.hitNormal[1]!, true); }
	{ view.setFloat32(offset + 8 + (0 * 4), val.hitPos[0]!, true); view.setFloat32(offset + 8 + (1 * 4), val.hitPos[1]!, true); }
	view.setUint32(offset + 16, val.count, true);
	view.setFloat32(offset + 20, val.distance, true);
	view.setInt32(offset + 24, val.hitIdx, true);
	view.setUint32(offset + 28, val.hitType, true);
	{ view.setInt32(offset + 32 + (0 * 4), val.hits[0]!, true); view.setInt32(offset + 32 + (1 * 4), val.hits[1]!, true); view.setInt32(offset + 32 + (2 * 4), val.hits[2]!, true); view.setInt32(offset + 32 + (3 * 4), val.hits[3]!, true); view.setInt32(offset + 32 + (4 * 4), val.hits[4]!, true); view.setInt32(offset + 32 + (5 * 4), val.hits[5]!, true); view.setInt32(offset + 32 + (6 * 4), val.hits[6]!, true); view.setInt32(offset + 32 + (7 * 4), val.hits[7]!, true); view.setInt32(offset + 32 + (8 * 4), val.hits[8]!, true); view.setInt32(offset + 32 + (9 * 4), val.hits[9]!, true); view.setInt32(offset + 32 + (10 * 4), val.hits[10]!, true); view.setInt32(offset + 32 + (11 * 4), val.hits[11]!, true); view.setInt32(offset + 32 + (12 * 4), val.hits[12]!, true); view.setInt32(offset + 32 + (13 * 4), val.hits[13]!, true); view.setInt32(offset + 32 + (14 * 4), val.hits[14]!, true); view.setInt32(offset + 32 + (15 * 4), val.hits[15]!, true); }
}

export function deserializeUnifiedSimulationParams(view: DataView, offset: number, outObj?: any): UnifiedSimulationParams {
	if (!outObj) {
		return {
			worldBounds: [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true), view.getFloat32(offset + 0 + (2 * 4), true), view.getFloat32(offset + 0 + (3 * 4), true)],
			domainOffset: [view.getFloat32(offset + 16 + (0 * 4), true), view.getFloat32(offset + 16 + (1 * 4), true)],
			erasePos: [view.getFloat32(offset + 24 + (0 * 4), true), view.getFloat32(offset + 24 + (1 * 4), true)],
			gravity: [view.getFloat32(offset + 32 + (0 * 4), true), view.getFloat32(offset + 32 + (1 * 4), true)],
			waterBrushPos: [view.getFloat32(offset + 40 + (0 * 4), true), view.getFloat32(offset + 40 + (1 * 4), true)],
			ambientTemp: view.getFloat32(offset + 48, true),
			collisionIterations: view.getUint32(offset + 52, true),
			condensationRate: view.getFloat32(offset + 56, true),
			dt: view.getFloat32(offset + 60, true),
			enableEdgeCollisions: view.getUint32(offset + 64, true),
			enableParticleCollisions: view.getUint32(offset + 68, true),
			eraseActive: view.getUint32(offset + 72, true),
			eraseRadiusSq: view.getFloat32(offset + 76, true),
			evaporationRate: view.getFloat32(offset + 80, true),
			globalDamping: view.getFloat32(offset + 84, true),
			heatRelease: view.getFloat32(offset + 88, true),
			ignitionTemp: view.getFloat32(offset + 92, true),
			isPaused: view.getUint32(offset + 96, true),
			mpm_damping: view.getFloat32(offset + 100, true),
			mpm_dx: view.getFloat32(offset + 104, true),
			mpm_gridRes: view.getUint32(offset + 108, true),
			mpm_invDx: view.getFloat32(offset + 112, true),
			mpm_numParticles: view.getUint32(offset + 116, true),
			numCommands: view.getUint32(offset + 120, true),
			numConstraints: view.getUint32(offset + 124, true),
			numObstacles: view.getUint32(offset + 128, true),
			numQueries: view.getUint32(offset + 132, true),
			phase: view.getUint32(offset + 136, true),
			reactionRate: view.getFloat32(offset + 140, true),
			substeps: view.getUint32(offset + 144, true),
			waterBrushActive: view.getUint32(offset + 148, true),
			waterBrushRadius: view.getFloat32(offset + 152, true),
			waterBrushStrength: view.getFloat32(offset + 156, true),
			waterDensityDissipation: view.getFloat32(offset + 160, true),
			waterRenderThreshold: view.getFloat32(offset + 164, true),
			waterThreshold: view.getFloat32(offset + 168, true),
			waterVaporThreshold: view.getFloat32(offset + 172, true),
			waterVelocityDissipation: view.getFloat32(offset + 176, true),
		} as any;
	}
	outObj.worldBounds = [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true), view.getFloat32(offset + 0 + (2 * 4), true), view.getFloat32(offset + 0 + (3 * 4), true)];
	outObj.domainOffset = [view.getFloat32(offset + 16 + (0 * 4), true), view.getFloat32(offset + 16 + (1 * 4), true)];
	outObj.erasePos = [view.getFloat32(offset + 24 + (0 * 4), true), view.getFloat32(offset + 24 + (1 * 4), true)];
	outObj.gravity = [view.getFloat32(offset + 32 + (0 * 4), true), view.getFloat32(offset + 32 + (1 * 4), true)];
	outObj.waterBrushPos = [view.getFloat32(offset + 40 + (0 * 4), true), view.getFloat32(offset + 40 + (1 * 4), true)];
	outObj.ambientTemp = view.getFloat32(offset + 48, true);
	outObj.collisionIterations = view.getUint32(offset + 52, true);
	outObj.condensationRate = view.getFloat32(offset + 56, true);
	outObj.dt = view.getFloat32(offset + 60, true);
	outObj.enableEdgeCollisions = view.getUint32(offset + 64, true);
	outObj.enableParticleCollisions = view.getUint32(offset + 68, true);
	outObj.eraseActive = view.getUint32(offset + 72, true);
	outObj.eraseRadiusSq = view.getFloat32(offset + 76, true);
	outObj.evaporationRate = view.getFloat32(offset + 80, true);
	outObj.globalDamping = view.getFloat32(offset + 84, true);
	outObj.heatRelease = view.getFloat32(offset + 88, true);
	outObj.ignitionTemp = view.getFloat32(offset + 92, true);
	outObj.isPaused = view.getUint32(offset + 96, true);
	outObj.mpm_damping = view.getFloat32(offset + 100, true);
	outObj.mpm_dx = view.getFloat32(offset + 104, true);
	outObj.mpm_gridRes = view.getUint32(offset + 108, true);
	outObj.mpm_invDx = view.getFloat32(offset + 112, true);
	outObj.mpm_numParticles = view.getUint32(offset + 116, true);
	outObj.numCommands = view.getUint32(offset + 120, true);
	outObj.numConstraints = view.getUint32(offset + 124, true);
	outObj.numObstacles = view.getUint32(offset + 128, true);
	outObj.numQueries = view.getUint32(offset + 132, true);
	outObj.phase = view.getUint32(offset + 136, true);
	outObj.reactionRate = view.getFloat32(offset + 140, true);
	outObj.substeps = view.getUint32(offset + 144, true);
	outObj.waterBrushActive = view.getUint32(offset + 148, true);
	outObj.waterBrushRadius = view.getFloat32(offset + 152, true);
	outObj.waterBrushStrength = view.getFloat32(offset + 156, true);
	outObj.waterDensityDissipation = view.getFloat32(offset + 160, true);
	outObj.waterRenderThreshold = view.getFloat32(offset + 164, true);
	outObj.waterThreshold = view.getFloat32(offset + 168, true);
	outObj.waterVaporThreshold = view.getFloat32(offset + 172, true);
	outObj.waterVelocityDissipation = view.getFloat32(offset + 176, true);
	return outObj;
}

export function serializeUnifiedSimulationParams(val: UnifiedSimulationParams, view: DataView, offset: number): void {
	{ view.setFloat32(offset + 0 + (0 * 4), val.worldBounds[0]!, true); view.setFloat32(offset + 0 + (1 * 4), val.worldBounds[1]!, true); view.setFloat32(offset + 0 + (2 * 4), val.worldBounds[2]!, true); view.setFloat32(offset + 0 + (3 * 4), val.worldBounds[3]!, true); }
	{ view.setFloat32(offset + 16 + (0 * 4), val.domainOffset[0]!, true); view.setFloat32(offset + 16 + (1 * 4), val.domainOffset[1]!, true); }
	{ view.setFloat32(offset + 24 + (0 * 4), val.erasePos[0]!, true); view.setFloat32(offset + 24 + (1 * 4), val.erasePos[1]!, true); }
	{ view.setFloat32(offset + 32 + (0 * 4), val.gravity[0]!, true); view.setFloat32(offset + 32 + (1 * 4), val.gravity[1]!, true); }
	{ view.setFloat32(offset + 40 + (0 * 4), val.waterBrushPos[0]!, true); view.setFloat32(offset + 40 + (1 * 4), val.waterBrushPos[1]!, true); }
	view.setFloat32(offset + 48, val.ambientTemp, true);
	view.setUint32(offset + 52, val.collisionIterations, true);
	view.setFloat32(offset + 56, val.condensationRate, true);
	view.setFloat32(offset + 60, val.dt, true);
	view.setUint32(offset + 64, val.enableEdgeCollisions, true);
	view.setUint32(offset + 68, val.enableParticleCollisions, true);
	view.setUint32(offset + 72, val.eraseActive, true);
	view.setFloat32(offset + 76, val.eraseRadiusSq, true);
	view.setFloat32(offset + 80, val.evaporationRate, true);
	view.setFloat32(offset + 84, val.globalDamping, true);
	view.setFloat32(offset + 88, val.heatRelease, true);
	view.setFloat32(offset + 92, val.ignitionTemp, true);
	view.setUint32(offset + 96, val.isPaused, true);
	view.setFloat32(offset + 100, val.mpm_damping, true);
	view.setFloat32(offset + 104, val.mpm_dx, true);
	view.setUint32(offset + 108, val.mpm_gridRes, true);
	view.setFloat32(offset + 112, val.mpm_invDx, true);
	view.setUint32(offset + 116, val.mpm_numParticles, true);
	view.setUint32(offset + 120, val.numCommands, true);
	view.setUint32(offset + 124, val.numConstraints, true);
	view.setUint32(offset + 128, val.numObstacles, true);
	view.setUint32(offset + 132, val.numQueries, true);
	view.setUint32(offset + 136, val.phase, true);
	view.setFloat32(offset + 140, val.reactionRate, true);
	view.setUint32(offset + 144, val.substeps, true);
	view.setUint32(offset + 148, val.waterBrushActive, true);
	view.setFloat32(offset + 152, val.waterBrushRadius, true);
	view.setFloat32(offset + 156, val.waterBrushStrength, true);
	view.setFloat32(offset + 160, val.waterDensityDissipation, true);
	view.setFloat32(offset + 164, val.waterRenderThreshold, true);
	view.setFloat32(offset + 168, val.waterThreshold, true);
	view.setFloat32(offset + 172, val.waterVaporThreshold, true);
	view.setFloat32(offset + 176, val.waterVelocityDissipation, true);
}

