const __textDecoder = typeof TextDecoder !== "undefined" ? new TextDecoder() : null;
const __textEncoder = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;


export const SIZEOF_Particle = 32;
export const SIZEOF_Constraint = 40;
export const SIZEOF_Obstacle = 32;
export const SIZEOF_MpmParticle = 80;
export const SIZEOF_ParticleCommand = 40;
export const SIZEOF_ConstraintCommand = 48;
export const SIZEOF_ObstacleCommand = 48;
export const SIZEOF_MpmCommand = 40;
export const SIZEOF_Command = 64;
export const SIZEOF_Query = 32;
export const SIZEOF_QueryResult = 96;
export const SIZEOF_SimulationParams = 128;

export function deserializeCommandTag(view: DataView, offset: number): CommandTag {
	const v = view.getUint8(offset);
	switch(v) {
		case 0: return "ConstraintCommand";
		case 1: return "MpmCommand";
		case 2: return "ObstacleCommand";
		case 3: return "ParticleCommand";
		default: throw new Error("Unknown Enum value for CommandTag: " + v);
	}
}

export function serializeCommandTag(val: CommandTag, view: DataView, offset: number): void {
	if(val === "ConstraintCommand") { view.setUint8(offset, 0); return; }
	if(val === "MpmCommand") { view.setUint8(offset, 1); return; }
	if(val === "ObstacleCommand") { view.setUint8(offset, 2); return; }
	if(val === "ParticleCommand") { view.setUint8(offset, 3); return; }
}

export function deserializeParticle(view: DataView, offset: number, outObj?: any): Particle {
	if (!outObj) {
		return {
			pos: [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true)],
			prevPos: [view.getFloat32(offset + 8 + (0 * 4), true), view.getFloat32(offset + 8 + (1 * 4), true)],
			friction: view.getFloat32(offset + 16, true),
			mass: view.getFloat32(offset + 20, true),
			object_data: view.getUint32(offset + 24, true),
			radius: view.getFloat32(offset + 28, true),
		} as any;
	}
	outObj.pos = [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true)];
	outObj.prevPos = [view.getFloat32(offset + 8 + (0 * 4), true), view.getFloat32(offset + 8 + (1 * 4), true)];
	outObj.friction = view.getFloat32(offset + 16, true);
	outObj.mass = view.getFloat32(offset + 20, true);
	outObj.object_data = view.getUint32(offset + 24, true);
	outObj.radius = view.getFloat32(offset + 28, true);
	return outObj;
}

export function serializeParticle(val: Particle, view: DataView, offset: number): void {
	{ view.setFloat32(offset + 0 + (0 * 4), val.pos[0]!, true); view.setFloat32(offset + 0 + (1 * 4), val.pos[1]!, true); }
	{ view.setFloat32(offset + 8 + (0 * 4), val.prevPos[0]!, true); view.setFloat32(offset + 8 + (1 * 4), val.prevPos[1]!, true); }
	view.setFloat32(offset + 16, val.friction, true);
	view.setFloat32(offset + 20, val.mass, true);
	view.setUint32(offset + 24, val.object_data, true);
	view.setFloat32(offset + 28, val.radius, true);
}

export function deserializeConstraint(view: DataView, offset: number, outObj?: any): Constraint {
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

export function serializeConstraint(val: Constraint, view: DataView, offset: number): void {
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

export function deserializeObstacle(view: DataView, offset: number, outObj?: any): Obstacle {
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

export function serializeObstacle(val: Obstacle, view: DataView, offset: number): void {
	{ view.setFloat32(offset + 0 + (0 * 4), val.params[0]!, true); view.setFloat32(offset + 0 + (1 * 4), val.params[1]!, true); view.setFloat32(offset + 0 + (2 * 4), val.params[2]!, true); view.setFloat32(offset + 0 + (3 * 4), val.params[3]!, true); }
	{ view.setFloat32(offset + 16 + (0 * 4), val.pos[0]!, true); view.setFloat32(offset + 16 + (1 * 4), val.pos[1]!, true); }
	view.setUint32(offset + 24, val.object_data, true);
	view.setFloat32(offset + 28, val.rotation, true);
}

export function deserializeMpmParticle(view: DataView, offset: number, outObj?: any): MpmParticle {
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
			type_mat: view.getUint32(offset + 68, true),
			volume: view.getFloat32(offset + 72, true),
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
	outObj.type_mat = view.getUint32(offset + 68, true);
	outObj.volume = view.getFloat32(offset + 72, true);
	return outObj;
}

export function serializeMpmParticle(val: MpmParticle, view: DataView, offset: number): void {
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
	view.setUint32(offset + 68, val.type_mat, true);
	view.setFloat32(offset + 72, val.volume, true);
}

export function deserializeCommandType(view: DataView, offset: number): CommandType {
	const v = view.getUint8(offset);
	switch(v) {
		case 0: return "ADD_PARTICLE";
		case 1: return "APPLY_IMPULSE";
		case 2: return "MOVE_PARTICLE";
		case 3: return "REM_CONSTRAINT";
		case 4: return "REM_PARTICLE";
		case 5: return "SET_CONSTRAINT";
		case 6: return "SET_OBSTACLE";
		case 7: return "SPAWN_MPM";
		case 8: return "UPDATE_ANCHOR";
		default: throw new Error("Unknown Enum value for CommandType: " + v);
	}
}

export function serializeCommandType(val: CommandType, view: DataView, offset: number): void {
	if(val === "ADD_PARTICLE") { view.setUint8(offset, 0); return; }
	if(val === "APPLY_IMPULSE") { view.setUint8(offset, 1); return; }
	if(val === "MOVE_PARTICLE") { view.setUint8(offset, 2); return; }
	if(val === "REM_CONSTRAINT") { view.setUint8(offset, 3); return; }
	if(val === "REM_PARTICLE") { view.setUint8(offset, 4); return; }
	if(val === "SET_CONSTRAINT") { view.setUint8(offset, 5); return; }
	if(val === "SET_OBSTACLE") { view.setUint8(offset, 6); return; }
	if(val === "SPAWN_MPM") { view.setUint8(offset, 7); return; }
	if(val === "UPDATE_ANCHOR") { view.setUint8(offset, 8); return; }
}

export function deserializeParticleCommandCmdType(view: DataView, offset: number): ParticleCommandCmdType {
	const v = view.getUint8(offset);
	switch(v) {
		case 0: return "ADD_PARTICLE";
		case 1: return "APPLY_IMPULSE";
		case 2: return "MOVE_PARTICLE";
		case 3: return "REM_PARTICLE";
		default: throw new Error("Unknown Enum value for ParticleCommandCmdType: " + v);
	}
}

export function serializeParticleCommandCmdType(val: ParticleCommandCmdType, view: DataView, offset: number): void {
	if(val === "ADD_PARTICLE") { view.setUint8(offset, 0); return; }
	if(val === "APPLY_IMPULSE") { view.setUint8(offset, 1); return; }
	if(val === "MOVE_PARTICLE") { view.setUint8(offset, 2); return; }
	if(val === "REM_PARTICLE") { view.setUint8(offset, 3); return; }
}

export function deserializeParticleCommand(view: DataView, offset: number, outObj?: any): ParticleCommand {
	if (!outObj) {
		return {
			pos: [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true)],
			prevPos: [view.getFloat32(offset + 8 + (0 * 4), true), view.getFloat32(offset + 8 + (1 * 4), true)],
			friction: view.getFloat32(offset + 16, true),
			index: view.getUint32(offset + 20, true),
			mass: view.getFloat32(offset + 24, true),
			meta: view.getUint32(offset + 28, true),
			radius: view.getFloat32(offset + 32, true),
			cmdType: deserializeParticleCommandCmdType(view, offset + 36),
		} as any;
	}
	outObj.pos = [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true)];
	outObj.prevPos = [view.getFloat32(offset + 8 + (0 * 4), true), view.getFloat32(offset + 8 + (1 * 4), true)];
	outObj.friction = view.getFloat32(offset + 16, true);
	outObj.index = view.getUint32(offset + 20, true);
	outObj.mass = view.getFloat32(offset + 24, true);
	outObj.meta = view.getUint32(offset + 28, true);
	outObj.radius = view.getFloat32(offset + 32, true);
	outObj.cmdType = deserializeParticleCommandCmdType(view, offset + 36);
	return outObj;
}

export function serializeParticleCommand(val: ParticleCommand, view: DataView, offset: number): void {
	{ view.setFloat32(offset + 0 + (0 * 4), val.pos[0]!, true); view.setFloat32(offset + 0 + (1 * 4), val.pos[1]!, true); }
	{ view.setFloat32(offset + 8 + (0 * 4), val.prevPos[0]!, true); view.setFloat32(offset + 8 + (1 * 4), val.prevPos[1]!, true); }
	view.setFloat32(offset + 16, val.friction, true);
	view.setUint32(offset + 20, val.index, true);
	view.setFloat32(offset + 24, val.mass, true);
	view.setUint32(offset + 28, val.meta, true);
	view.setFloat32(offset + 32, val.radius, true);
	serializeParticleCommandCmdType(val.cmdType, view, offset + 36);
}

export function deserializeConstraintCommandCmdType(view: DataView, offset: number): ConstraintCommandCmdType {
	const v = view.getUint8(offset);
	switch(v) {
		case 0: return "REM_CONSTRAINT";
		case 1: return "SET_CONSTRAINT";
		case 2: return "UPDATE_ANCHOR";
		default: throw new Error("Unknown Enum value for ConstraintCommandCmdType: " + v);
	}
}

export function serializeConstraintCommandCmdType(val: ConstraintCommandCmdType, view: DataView, offset: number): void {
	if(val === "REM_CONSTRAINT") { view.setUint8(offset, 0); return; }
	if(val === "SET_CONSTRAINT") { view.setUint8(offset, 1); return; }
	if(val === "UPDATE_ANCHOR") { view.setUint8(offset, 2); return; }
}

export function deserializeConstraintCommand(view: DataView, offset: number, outObj?: any): ConstraintCommand {
	if (!outObj) {
		return {
			extra: [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true)],
			breakThreshold: view.getFloat32(offset + 8, true),
			compliance: view.getFloat32(offset + 12, true),
			idxA: view.getInt32(offset + 16, true),
			idxB: view.getInt32(offset + 20, true),
			idxC: view.getInt32(offset + 24, true),
			index: view.getUint32(offset + 28, true),
			restValue: view.getFloat32(offset + 32, true),
			type_color: view.getUint32(offset + 36, true),
			cmdType: deserializeConstraintCommandCmdType(view, offset + 40),
		} as any;
	}
	outObj.extra = [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true)];
	outObj.breakThreshold = view.getFloat32(offset + 8, true);
	outObj.compliance = view.getFloat32(offset + 12, true);
	outObj.idxA = view.getInt32(offset + 16, true);
	outObj.idxB = view.getInt32(offset + 20, true);
	outObj.idxC = view.getInt32(offset + 24, true);
	outObj.index = view.getUint32(offset + 28, true);
	outObj.restValue = view.getFloat32(offset + 32, true);
	outObj.type_color = view.getUint32(offset + 36, true);
	outObj.cmdType = deserializeConstraintCommandCmdType(view, offset + 40);
	return outObj;
}

export function serializeConstraintCommand(val: ConstraintCommand, view: DataView, offset: number): void {
	{ view.setFloat32(offset + 0 + (0 * 4), val.extra[0]!, true); view.setFloat32(offset + 0 + (1 * 4), val.extra[1]!, true); }
	view.setFloat32(offset + 8, val.breakThreshold, true);
	view.setFloat32(offset + 12, val.compliance, true);
	view.setInt32(offset + 16, val.idxA, true);
	view.setInt32(offset + 20, val.idxB, true);
	view.setInt32(offset + 24, val.idxC, true);
	view.setUint32(offset + 28, val.index, true);
	view.setFloat32(offset + 32, val.restValue, true);
	view.setUint32(offset + 36, val.type_color, true);
	serializeConstraintCommandCmdType(val.cmdType, view, offset + 40);
}

export function deserializeObstacleCommand(view: DataView, offset: number, outObj?: any): ObstacleCommand {
	if (!outObj) {
		return {
			params: [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true), view.getFloat32(offset + 0 + (2 * 4), true), view.getFloat32(offset + 0 + (3 * 4), true)],
			pos: [view.getFloat32(offset + 16 + (0 * 4), true), view.getFloat32(offset + 16 + (1 * 4), true)],
			index: view.getUint32(offset + 24, true),
			meta: view.getUint32(offset + 28, true),
			rotation: view.getFloat32(offset + 32, true),
			cmdType: "SET_OBSTACLE",
		} as any;
	}
	outObj.params = [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true), view.getFloat32(offset + 0 + (2 * 4), true), view.getFloat32(offset + 0 + (3 * 4), true)];
	outObj.pos = [view.getFloat32(offset + 16 + (0 * 4), true), view.getFloat32(offset + 16 + (1 * 4), true)];
	outObj.index = view.getUint32(offset + 24, true);
	outObj.meta = view.getUint32(offset + 28, true);
	outObj.rotation = view.getFloat32(offset + 32, true);
	outObj.cmdType = "SET_OBSTACLE";
	return outObj;
}

export function serializeObstacleCommand(val: ObstacleCommand, view: DataView, offset: number): void {
	{ view.setFloat32(offset + 0 + (0 * 4), val.params[0]!, true); view.setFloat32(offset + 0 + (1 * 4), val.params[1]!, true); view.setFloat32(offset + 0 + (2 * 4), val.params[2]!, true); view.setFloat32(offset + 0 + (3 * 4), val.params[3]!, true); }
	{ view.setFloat32(offset + 16 + (0 * 4), val.pos[0]!, true); view.setFloat32(offset + 16 + (1 * 4), val.pos[1]!, true); }
	view.setUint32(offset + 24, val.index, true);
	view.setUint32(offset + 28, val.meta, true);
	view.setFloat32(offset + 32, val.rotation, true);
	view.setUint8(offset + 36, 0);
}

export function deserializeMpmCommand(view: DataView, offset: number, outObj?: any): MpmCommand {
	if (!outObj) {
		return {
			pos: [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true)],
			bulkModulus: view.getFloat32(offset + 8, true),
			color: view.getUint32(offset + 12, true),
			gamma: view.getFloat32(offset + 16, true),
			index: view.getUint32(offset + 20, true),
			mass: view.getFloat32(offset + 24, true),
			type_mat: view.getUint32(offset + 28, true),
			volume: view.getFloat32(offset + 32, true),
			cmdType: "SPAWN_MPM",
		} as any;
	}
	outObj.pos = [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true)];
	outObj.bulkModulus = view.getFloat32(offset + 8, true);
	outObj.color = view.getUint32(offset + 12, true);
	outObj.gamma = view.getFloat32(offset + 16, true);
	outObj.index = view.getUint32(offset + 20, true);
	outObj.mass = view.getFloat32(offset + 24, true);
	outObj.type_mat = view.getUint32(offset + 28, true);
	outObj.volume = view.getFloat32(offset + 32, true);
	outObj.cmdType = "SPAWN_MPM";
	return outObj;
}

export function serializeMpmCommand(val: MpmCommand, view: DataView, offset: number): void {
	{ view.setFloat32(offset + 0 + (0 * 4), val.pos[0]!, true); view.setFloat32(offset + 0 + (1 * 4), val.pos[1]!, true); }
	view.setFloat32(offset + 8, val.bulkModulus, true);
	view.setUint32(offset + 12, val.color, true);
	view.setFloat32(offset + 16, val.gamma, true);
	view.setUint32(offset + 20, val.index, true);
	view.setFloat32(offset + 24, val.mass, true);
	view.setUint32(offset + 28, val.type_mat, true);
	view.setFloat32(offset + 32, val.volume, true);
	view.setUint8(offset + 36, 0);
}

export function deserializeCommand(view: DataView, offset: number): Command {
	const tag = view.getUint8(offset + 0);
	switch(tag) {
		case 0: { const obj = deserializeConstraintCommand(view, offset + 16); (obj as any).kind = "ConstraintCommand"; return obj as any; }
		case 1: { const obj = deserializeMpmCommand(view, offset + 16); (obj as any).kind = "MpmCommand"; return obj as any; }
		case 2: { const obj = deserializeObstacleCommand(view, offset + 16); (obj as any).kind = "ObstacleCommand"; return obj as any; }
		case 3: { const obj = deserializeParticleCommand(view, offset + 16); (obj as any).kind = "ParticleCommand"; return obj as any; }
		default: throw new Error("Unknown Union tag for Command: " + tag);
	}
}

export function serializeCommand(val: Command, view: DataView, offset: number): void {
	switch(val.kind) {
		case "ConstraintCommand": {
			view.setUint8(offset + 0, 0);
			serializeConstraintCommand(val, view, offset + 16);
			break;
		}
		case "MpmCommand": {
			view.setUint8(offset + 0, 1);
			serializeMpmCommand(val, view, offset + 16);
			break;
		}
		case "ObstacleCommand": {
			view.setUint8(offset + 0, 2);
			serializeObstacleCommand(val, view, offset + 16);
			break;
		}
		case "ParticleCommand": {
			view.setUint8(offset + 0, 3);
			serializeParticleCommand(val, view, offset + 16);
			break;
		}
	}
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

export function deserializeSimulationParams(view: DataView, offset: number, outObj?: any): SimulationParams {
	if (!outObj) {
		return {
			worldBounds: [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true), view.getFloat32(offset + 0 + (2 * 4), true), view.getFloat32(offset + 0 + (3 * 4), true)],
			domainOffset: [view.getFloat32(offset + 16 + (0 * 4), true), view.getFloat32(offset + 16 + (1 * 4), true)],
			erasePos: [view.getFloat32(offset + 24 + (0 * 4), true), view.getFloat32(offset + 24 + (1 * 4), true)],
			gravity: [view.getFloat32(offset + 32 + (0 * 4), true), view.getFloat32(offset + 32 + (1 * 4), true)],
			collisionIterations: view.getUint32(offset + 40, true),
			dt: view.getFloat32(offset + 44, true),
			enableEdgeCollisions: view.getUint32(offset + 48, true),
			enableParticleCollisions: view.getUint32(offset + 52, true),
			eraseActive: view.getUint32(offset + 56, true),
			eraseRadiusSq: view.getFloat32(offset + 60, true),
			globalDamping: view.getFloat32(offset + 64, true),
			isPaused: view.getUint32(offset + 68, true),
			mpm_damping: view.getFloat32(offset + 72, true),
			mpm_dx: view.getFloat32(offset + 76, true),
			mpm_gridRes: view.getUint32(offset + 80, true),
			mpm_invDx: view.getFloat32(offset + 84, true),
			mpm_numParticles: view.getUint32(offset + 88, true),
			numCommands: view.getUint32(offset + 92, true),
			numConstraints: view.getUint32(offset + 96, true),
			numObstacles: view.getUint32(offset + 100, true),
			numQueries: view.getUint32(offset + 104, true),
			phase: view.getUint32(offset + 108, true),
			substeps: view.getUint32(offset + 112, true),
		} as any;
	}
	outObj.worldBounds = [view.getFloat32(offset + 0 + (0 * 4), true), view.getFloat32(offset + 0 + (1 * 4), true), view.getFloat32(offset + 0 + (2 * 4), true), view.getFloat32(offset + 0 + (3 * 4), true)];
	outObj.domainOffset = [view.getFloat32(offset + 16 + (0 * 4), true), view.getFloat32(offset + 16 + (1 * 4), true)];
	outObj.erasePos = [view.getFloat32(offset + 24 + (0 * 4), true), view.getFloat32(offset + 24 + (1 * 4), true)];
	outObj.gravity = [view.getFloat32(offset + 32 + (0 * 4), true), view.getFloat32(offset + 32 + (1 * 4), true)];
	outObj.collisionIterations = view.getUint32(offset + 40, true);
	outObj.dt = view.getFloat32(offset + 44, true);
	outObj.enableEdgeCollisions = view.getUint32(offset + 48, true);
	outObj.enableParticleCollisions = view.getUint32(offset + 52, true);
	outObj.eraseActive = view.getUint32(offset + 56, true);
	outObj.eraseRadiusSq = view.getFloat32(offset + 60, true);
	outObj.globalDamping = view.getFloat32(offset + 64, true);
	outObj.isPaused = view.getUint32(offset + 68, true);
	outObj.mpm_damping = view.getFloat32(offset + 72, true);
	outObj.mpm_dx = view.getFloat32(offset + 76, true);
	outObj.mpm_gridRes = view.getUint32(offset + 80, true);
	outObj.mpm_invDx = view.getFloat32(offset + 84, true);
	outObj.mpm_numParticles = view.getUint32(offset + 88, true);
	outObj.numCommands = view.getUint32(offset + 92, true);
	outObj.numConstraints = view.getUint32(offset + 96, true);
	outObj.numObstacles = view.getUint32(offset + 100, true);
	outObj.numQueries = view.getUint32(offset + 104, true);
	outObj.phase = view.getUint32(offset + 108, true);
	outObj.substeps = view.getUint32(offset + 112, true);
	return outObj;
}

export function serializeSimulationParams(val: SimulationParams, view: DataView, offset: number): void {
	{ view.setFloat32(offset + 0 + (0 * 4), val.worldBounds[0]!, true); view.setFloat32(offset + 0 + (1 * 4), val.worldBounds[1]!, true); view.setFloat32(offset + 0 + (2 * 4), val.worldBounds[2]!, true); view.setFloat32(offset + 0 + (3 * 4), val.worldBounds[3]!, true); }
	{ view.setFloat32(offset + 16 + (0 * 4), val.domainOffset[0]!, true); view.setFloat32(offset + 16 + (1 * 4), val.domainOffset[1]!, true); }
	{ view.setFloat32(offset + 24 + (0 * 4), val.erasePos[0]!, true); view.setFloat32(offset + 24 + (1 * 4), val.erasePos[1]!, true); }
	{ view.setFloat32(offset + 32 + (0 * 4), val.gravity[0]!, true); view.setFloat32(offset + 32 + (1 * 4), val.gravity[1]!, true); }
	view.setUint32(offset + 40, val.collisionIterations, true);
	view.setFloat32(offset + 44, val.dt, true);
	view.setUint32(offset + 48, val.enableEdgeCollisions, true);
	view.setUint32(offset + 52, val.enableParticleCollisions, true);
	view.setUint32(offset + 56, val.eraseActive, true);
	view.setFloat32(offset + 60, val.eraseRadiusSq, true);
	view.setFloat32(offset + 64, val.globalDamping, true);
	view.setUint32(offset + 68, val.isPaused, true);
	view.setFloat32(offset + 72, val.mpm_damping, true);
	view.setFloat32(offset + 76, val.mpm_dx, true);
	view.setUint32(offset + 80, val.mpm_gridRes, true);
	view.setFloat32(offset + 84, val.mpm_invDx, true);
	view.setUint32(offset + 88, val.mpm_numParticles, true);
	view.setUint32(offset + 92, val.numCommands, true);
	view.setUint32(offset + 96, val.numConstraints, true);
	view.setUint32(offset + 100, val.numObstacles, true);
	view.setUint32(offset + 104, val.numQueries, true);
	view.setUint32(offset + 108, val.phase, true);
	view.setUint32(offset + 112, val.substeps, true);
}

