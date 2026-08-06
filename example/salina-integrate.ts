import { $ as salinaScope, ENGINE } from "../../sandblaster/packages/schema/src/schema";
import { scope } from "arktype";
import { parseComputeShader, Sandblaster } from "../src";
import { wgsl } from "@schema-pop/schema";

const $builtins = scope({ ...wgsl.import() });

export interface SalinaIntegrateBuffers {
	simulation: GPUBuffer;
	state: GPUBuffer;
	spatials: GPUBuffer;
	particles: GPUBuffer;
	particlesSnap: GPUBuffer;
	xpbdAcc: GPUBuffer;
	audioSignals: GPUBuffer;
}

export interface SalinaIntegrateSources {
	shader: string;
	constants: string;
	helpers: string;
	reactions: string;
	xpbdHelpers: string;
	sdf: string;
}

/** Real Salina integrate pipeline expressed through the v2 resource model. */
export function defineSalinaIntegrate(
	buffers: SalinaIntegrateBuffers,
	sources: SalinaIntegrateSources,
) {
	const legacy = parseComputeShader(sources.shader, "integrate");
	const engine = Sandblaster.create(salinaScope, { codec: "jit" });
	const invocation = $builtins.type({ id: "global_invocation_id" });

	const simulation = engine.buffer(engine.type("Simulation"), {
		label: "simulation",
		buffer: buffers.simulation,
		representation: "native",
	});
	const state = engine.buffer(engine.type("SimulationState"), {
		label: "state",
		buffer: buffers.state,
		representation: "packed",
	});
	const spatials = engine.buffer(engine.type("Spatials"), {
		label: "spatials",
		buffer: buffers.spatials,
		representation: "native",
	});
	const particles = engine.buffer(engine.type("Particle"), {
		label: "particles",
		buffer: buffers.particles,
		count: ENGINE.MAX_PARTICLES,
		representation: "packed",
	});
	const particlesSnap = engine.buffer(engine.type("Particle"), {
		label: "particles_snap",
		buffer: buffers.particlesSnap,
		count: ENGINE.MAX_PARTICLES,
		representation: "packed",
	});
	const xpbdAcc = engine.buffer(engine.type("XpbdAccumulators"), {
		label: "xpbd_acc",
		buffer: buffers.xpbdAcc,
		representation: "native",
	});
	const audioSignals = engine.buffer(engine.type("AudioSignals"), {
		label: "audioSignals",
		buffer: buffers.audioSignals,
		representation: "native",
	});

	// const buffers = engine.buffers(
	// simulation: "Simulation",
	// particles: `Particle[] == ${ENGINE.MAX_PARTICLES}`,
	//)

	const integrate = engine.compute({
		label: "integrate",
		types: [
			engine.type("SdfShape"),
			engine.type("Force"),
			engine.type("ForceField"),
			engine.type("GasType"),
			engine.type("MpmType"),
			engine.type("SolidType"),
			engine.type("XpbdMaterial"),
			engine.type("MpmParticle"),
		],
		// (keyof scope.exportedTypes)[] ?
		codecs: [engine.type("AudioImpact")],
		resources: {
			simulation: {
				resource: simulation,
				group: 0,
				buffer: { type: "read-only-storage" },
			},
			state_raw: { resource: state, group: 0 },
			spatials: { resource: spatials, group: 0 },
			particles: { resource: particles, group: 1 },
			particles_snap: { resource: particlesSnap, group: 1 },
			xpbd_acc: { resource: xpbdAcc, group: 1 },
			audioSignals: { resource: audioSignals, group: 3 },
		},
		includes: [
			sources.constants,
			sources.helpers,
			sources.reactions,
			sources.xpbdHelpers,
			sources.sdf,
			legacy.include,
		],
		compute: {
			entryPoint: legacy.entryPoint,
			params: invocation,
			workgroupSize: legacy.workgroupSize,
			code: legacy.code,
		},
	});

	return {
		engine,
		integrate,
		resources: {
			simulation,
			state,
			spatials,
			particles,
			particlesSnap,
			xpbdAcc,
			audioSignals,
		},
	};
}
