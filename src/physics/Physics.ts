import { PhysicsState } from "./PhysicsState";
import { PhysicsQueries } from "./PhysicsQueries";
import * as PhysicsUtils from "./PhysicsUtils";
import {
	MPM_GRID_RES,
	MPM_DOMAIN,
	MPM_GRID_SIZE,
	MPM_MAX_PARTICLES,
	MAX_PARTICLES,
	MAX_CONSTRAINTS,
	MAX_OBSTACLES,
	MAX_COLORS,
	MAX_QUERIES,
	COLLISION_GRID_SIZE,
	SDF_SIZE,
	SDF_WIDTH,
	SDF_HEIGHT,
	type SimulationParams,
} from "../types";
import type { Vec2 } from "@/core/types";
import { shaderCode } from "./wgsl";
import {
	SIZEOF_MpmParticle,
	SIZEOF_MpmGridNode,
	SIZEOF_SimulationParams,
	SIZEOF_SimulationState,
	SIZEOF_MpmMaterial,
	SIZEOF_Query,
	SIZEOF_QueryResult,
	SIZEOF_Particle,
	serializeSimulationParams,
	serializeSimulationState,
	deserializeParticle,
	deserializeConstraint,
} from "./Codec";
import { PHYSICS_PIPELINE_BINDINGS } from "./GpuBindings";
import { buildMaterialsBuffer, MAX_MATERIALS } from "./Materials";

// Offsety pól w SimulationState dla cząstkowych updateów (małe writeBuffery
// zamiast pełnej serializacji per phase). Z auto-gen Codec.ts.
const OFFSET_STATE_JFA_STEP    = 52;
const OFFSET_STATE_NUM_QUERIES = 84;

export class Physics {
	device: GPUDevice;
	ready = false;

	state = new PhysicsState();
	queries = new PhysicsQueries(this);
	stateVersion = 0;

	// GPU buffers — group 0
	particleBuffer!: GPUBuffer;
	constraintBuffer!: GPUBuffer;
	obstacleBuffer!: GPUBuffer;
	paramsBuffer!: GPUBuffer;              // SimulationParams uniform (sliders, shared)
	materialsBuffer!: GPUBuffer;
	stateBuffers: GPUBuffer[] = [];        // SimulationState uniform per phase (MAX_COLORS)

	// group 1 — terrain SDF
	terrainSdfBuffer!: GPUBuffer;
	jfaSeedsBuffer!: GPUBuffer;
	jfaSeedsPingBuffer!: GPUBuffer;
	private dummyMaskTexture!: GPUTexture;

	// group 2 — MPM + XPBD particle-particle collision
	mpmParticleBuffer!: GPUBuffer;
	mpmGridBuffer!: GPUBuffer;
	xpbdForcesBuffer!: GPUBuffer;
	collisionGridBuffer!: GPUBuffer;
	collisionNextBuffer!: GPUBuffer;
	particlesSnapBuffer!: GPUBuffer;

	// group 3 — queries
	queryBuffer!: GPUBuffer;
	queryResultBuffer!: GPUBuffer;

	// staging (readback)
	stagingBuffer!: GPUBuffer;
	queryStagingBuffer!: GPUBuffer;

	private mpmUploadedCount = 0;

	bindGroups0: GPUBindGroup[] = [];     // group 0, jeden na fazę (per stateBuffer)
	sdfBindGroup!: GPUBindGroup;          // group 1; init: dummy 1×1 texture; rebuildSDF: real mask
	mpmBindGroup!: GPUBindGroup;          // group 2
	queryBindGroup!: GPUBindGroup;        // group 3

	private bgl0!: GPUBindGroupLayout;
	private bgl1!: GPUBindGroupLayout;
	private bgl2!: GPUBindGroupLayout;
	private bgl3!: GPUBindGroupLayout;
	private pipelineLayout!: GPUPipelineLayout;

	pipelines: Record<string, GPUComputePipeline> = {};
	isReadingBack = false;
	private lastSdfTexture: GPUTexture | null = null;

	constructor(device: GPUDevice) {
		this.device = device;
	}

	async init() {
		const shaderModule = this.device.createShaderModule({ code: shaderCode });

		const usageRW = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
		const usageRO = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
		const usageStorage = GPUBufferUsage.STORAGE;

		this.particleBuffer    = this.device.createBuffer({ label: "Physics_Particles",    size: this.state.particlesBuffer.byteLength,    usage: usageRW });
		this.constraintBuffer  = this.device.createBuffer({ label: "Physics_Constraints",  size: this.state.constraintsBuffer.byteLength,  usage: usageRO });
		this.obstacleBuffer    = this.device.createBuffer({ label: "Physics_Obstacles",    size: this.state.obstaclesBuffer.byteLength,    usage: usageRO });
		this.materialsBuffer   = this.device.createBuffer({ label: "Physics_Materials",    size: MAX_MATERIALS * SIZEOF_MpmMaterial,       usage: usageRO });

		this.paramsBuffer = this.device.createBuffer({
			label: "Physics_Params", size: SIZEOF_SimulationParams,
			usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
		});

		// group 1
		this.terrainSdfBuffer    = this.device.createBuffer({ label: "Physics_TerrainSDF",     size: SDF_SIZE * 4,         usage: usageRW });
		this.jfaSeedsBuffer      = this.device.createBuffer({ label: "Physics_JfaSeeds",       size: SDF_SIZE * 8,         usage: usageStorage });
		this.jfaSeedsPingBuffer  = this.device.createBuffer({ label: "Physics_JfaSeedsPing",   size: SDF_SIZE * 8,         usage: usageStorage });
		this.dummyMaskTexture = this.device.createTexture({
			label: "Physics_DummyMask", size: [1, 1], format: "r8unorm",
			usage: GPUTextureUsage.TEXTURE_BINDING,
		});

		// group 2
		this.mpmParticleBuffer   = this.device.createBuffer({ label: "Physics_MpmParticles",   size: MPM_MAX_PARTICLES * SIZEOF_MpmParticle, usage: usageRW });
		this.mpmGridBuffer       = this.device.createBuffer({ label: "Physics_MpmGrid",        size: MPM_GRID_SIZE     * SIZEOF_MpmGridNode, usage: usageStorage });
		this.xpbdForcesBuffer    = this.device.createBuffer({ label: "Physics_XpbdForces",     size: MAX_PARTICLES * 7 * 4,                  usage: usageStorage });
		this.collisionGridBuffer = this.device.createBuffer({ label: "Physics_CollisionGrid",  size: COLLISION_GRID_SIZE * 4,                usage: usageStorage });
		this.collisionNextBuffer = this.device.createBuffer({ label: "Physics_CollisionNext",  size: MAX_PARTICLES * 4,                      usage: usageStorage });
		this.particlesSnapBuffer = this.device.createBuffer({ label: "Physics_ParticlesSnap",  size: MAX_PARTICLES * SIZEOF_Particle,        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });

		// group 3
		this.queryBuffer        = this.device.createBuffer({ label: "Physics_Queries",       size: MAX_QUERIES * SIZEOF_Query,             usage: usageRO });
		this.queryResultBuffer  = this.device.createBuffer({ label: "Physics_QueryResults",  size: MAX_QUERIES * SIZEOF_QueryResult,       usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });

		// staging
		this.stagingBuffer      = this.device.createBuffer({ label: "Physics_Staging",       size: this.state.particlesBuffer.byteLength,  usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
		this.queryStagingBuffer = this.device.createBuffer({ label: "Physics_QueryStaging",  size: MAX_QUERIES * SIZEOF_QueryResult,       usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });

		this.device.queue.writeBuffer(this.materialsBuffer, 0, buildMaterialsBuffer());

		// --- Bind group layouts z generated PHYSICS_PIPELINE_BINDINGS ---
		this.bgl0 = this.device.createBindGroupLayout({ label: "Physics_BGL0", entries: PHYSICS_PIPELINE_BINDINGS.group0 });
		this.bgl1 = this.device.createBindGroupLayout({ label: "Physics_BGL1", entries: PHYSICS_PIPELINE_BINDINGS.group1 });
		this.bgl2 = this.device.createBindGroupLayout({ label: "Physics_BGL2", entries: PHYSICS_PIPELINE_BINDINGS.group2 });
		this.bgl3 = this.device.createBindGroupLayout({ label: "Physics_BGL3", entries: PHYSICS_PIPELINE_BINDINGS.group3 });
		this.pipelineLayout = this.device.createPipelineLayout({
			label: "Physics_PipelineLayout",
			bindGroupLayouts: [this.bgl0, this.bgl1, this.bgl2, this.bgl3],
		});

		// --- per-phase stateBuffers + bindGroups0 ---
		for (let i = 0; i < MAX_COLORS; i++) {
			const sBuf = this.device.createBuffer({
				label: `Physics_State_Phase_${i}`,
				size: SIZEOF_SimulationState,
				usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
			});
			this.stateBuffers.push(sBuf);

			this.bindGroups0.push(this.device.createBindGroup({
				label: `Physics_BG0_Phase_${i}`,
				layout: this.bgl0,
				entries: [
					{ binding: 0, resource: { buffer: this.particleBuffer } },
					{ binding: 1, resource: { buffer: this.constraintBuffer } },
					{ binding: 2, resource: { buffer: this.obstacleBuffer } },
					{ binding: 3, resource: { buffer: this.paramsBuffer } },
					{ binding: 4, resource: { buffer: this.materialsBuffer } },
					{ binding: 5, resource: { buffer: sBuf } },
				],
			}));
		}

		// Dummy SDF mask bind group — rebuildSDF podmieni na realną.
		this.sdfBindGroup = this.device.createBindGroup({
			label: "Physics_BG1_Dummy",
			layout: this.bgl1,
			entries: [
				{ binding: 0, resource: this.dummyMaskTexture.createView() },
				{ binding: 1, resource: { buffer: this.terrainSdfBuffer } },
				{ binding: 2, resource: { buffer: this.jfaSeedsBuffer } },
				{ binding: 3, resource: { buffer: this.jfaSeedsPingBuffer } },
			],
		});

		this.mpmBindGroup = this.device.createBindGroup({
			label: "Physics_BG2_Mpm",
			layout: this.bgl2,
			entries: [
				{ binding: 0, resource: { buffer: this.mpmParticleBuffer } },
				{ binding: 1, resource: { buffer: this.mpmGridBuffer } },
				{ binding: 2, resource: { buffer: this.xpbdForcesBuffer } },
				{ binding: 3, resource: { buffer: this.collisionGridBuffer } },
				{ binding: 4, resource: { buffer: this.collisionNextBuffer } },
				{ binding: 5, resource: { buffer: this.particlesSnapBuffer } },
			],
		});

		this.queryBindGroup = this.device.createBindGroup({
			label: "Physics_BG3_Queries",
			layout: this.bgl3,
			entries: [
				{ binding: 0, resource: { buffer: this.queryBuffer } },
				{ binding: 1, resource: { buffer: this.queryResultBuffer } },
			],
		});

		// --- Pipelines ---
		const createPipe = (entry: string) => this.device.createComputePipeline({
			label: `Physics_Pipeline_${entry}`,
			layout: this.pipelineLayout,
			compute: { module: shaderModule, entryPoint: entry },
		});

		const entryPoints = [
			"mpm_erase",
			"clearLambdas",
			"clearGrid",
			"buildGrid",
			"buildGridSnap",
			"integrate",
			"solveConstraints",
			"solveCollisions",
			"solveParticleCollisions",
			"solveEdgeCollisions",
			"processQueries",
			"mpm_clear_grid",
			"mpm_p2g",
			"mpm_grid_solve",
			"mpm_g2p",
			"coupled_collision",
			"sdf_init",
			"sdf_step_to_ping",
			"sdf_step_to_pong",
			"sdf_finalize",
		];
		for (const e of entryPoints) this.pipelines[e] = createPipe(e);

		this.ready = true;
	}

	/** Wgrywa dane SDF terenu (256×512 floats) bezpośrednio do bufora `terrain_sdf`. */
	setTerrainSDF(sdfData: Float32Array) {
		if (!this.ready) return;
		this.device.queue.writeBuffer(this.terrainSdfBuffer, 0, sdfData);
	}

	/** Pełny GPU JFA pipeline: init → log2(maxRes) kroków flood → finalize. */
	rebuildSDF(maskTexture: GPUTexture) {
		if (!this.ready) return;

		if (this.lastSdfTexture !== maskTexture) {
			this.lastSdfTexture = maskTexture;
			this.sdfBindGroup = this.device.createBindGroup({
				label: "Physics_BG1_TerrainMask",
				layout: this.bgl1,
				entries: [
					{ binding: 0, resource: maskTexture.createView() },
					{ binding: 1, resource: { buffer: this.terrainSdfBuffer } },
					{ binding: 2, resource: { buffer: this.jfaSeedsBuffer } },
					{ binding: 3, resource: { buffer: this.jfaSeedsPingBuffer } },
				],
			});
		}

		const enc = this.device.createCommandEncoder();
		const bind = (pass: GPUComputePassEncoder) => {
			pass.setBindGroup(0, this.bindGroups0[0]!);
			pass.setBindGroup(1, this.sdfBindGroup);
			pass.setBindGroup(2, this.mpmBindGroup);
			pass.setBindGroup(3, this.queryBindGroup);
		};

		const passInit = enc.beginComputePass();
		bind(passInit);
		passInit.setPipeline(this.pipelines["sdf_init"]!);
		passInit.dispatchWorkgroups(16, 32);
		passInit.end();

		let step = 256;
		let ping = true;
		while (step >= 1) {
			this.device.queue.writeBuffer(this.stateBuffers[0]!, OFFSET_STATE_JFA_STEP, new Uint32Array([step]));

			const passStep = enc.beginComputePass();
			bind(passStep);
			passStep.setPipeline(this.pipelines[ping ? "sdf_step_to_ping" : "sdf_step_to_pong"]!);
			passStep.dispatchWorkgroups(16, 32);
			passStep.end();

			ping = !ping;
			step /= 2;
		}

		const passFinal = enc.beginComputePass();
		bind(passFinal);
		passFinal.setPipeline(this.pipelines["sdf_finalize"]!);
		passFinal.dispatchWorkgroups(16, 32);
		passFinal.end();

		this.device.queue.submit([enc.finish()]);
	}

	step(params: SimulationParams) {
		if (!this.ready) return;

		// Upload CPU mirror → GPU (start of frame).
		this.device.queue.writeBuffer(this.particleBuffer,   0, this.state.particlesBuffer);
		this.device.queue.writeBuffer(this.constraintBuffer, 0, this.state.constraintsBuffer);
		this.device.queue.writeBuffer(this.obstacleBuffer,   0, this.state.obstaclesBuffer);

		// Incremental MPM upload.
		if (this.state.numMpmParticles < this.mpmUploadedCount) this.mpmUploadedCount = 0;
		if (this.state.numMpmParticles > this.mpmUploadedCount) {
			const start = this.mpmUploadedCount;
			const count = this.state.numMpmParticles - start;
			this.device.queue.writeBuffer(
				this.mpmParticleBuffer,
				start * SIZEOF_MpmParticle,
				this.state.mpmParticlesBuffer,
				start * SIZEOF_MpmParticle,
				count * SIZEOF_MpmParticle,
			);
			this.mpmUploadedCount = this.state.numMpmParticles;
		}
		if (this.state.mpmDirtySlots.length > 0) {
			for (const idx of this.state.mpmDirtySlots) {
				this.device.queue.writeBuffer(
					this.mpmParticleBuffer,
					idx * SIZEOF_MpmParticle,
					this.state.mpmParticlesBuffer,
					idx * SIZEOF_MpmParticle,
					SIZEOF_MpmParticle,
				);
			}
			this.state.mpmDirtySlots.length = 0;
		}

		const pDispatch = Math.max(1, Math.ceil((this.state.highestParticleIdx + 1) / 64));
		const cDispatch = Math.max(1, Math.ceil((this.state.highestConstraintIdx + 1) / 64));
		const subDt = params.substeps > 0 ? (params.dt / params.substeps) : params.dt;

		// Params uniform (shared across phases — same value every frame).
		{
			const data = new ArrayBuffer(SIZEOF_SimulationParams);
			const view = new DataView(data);
			serializeSimulationParams({
				dt: subDt,
				substeps: params.substeps,
				gravityY: params.gravity[1] ?? -9.81,
				constraintIterations: params.constraintIterations ?? 6,
				collisionIterations: params.collisionIterations,
				globalDamping: params.globalDamping ?? 0.995,
				mpmDamping: params.mpmDamping ?? 0.99995,
				mpmDrag: params.mpmDrag ?? 250,
				terrainOpacity: params.terrainOpacity ?? 0.5,
			}, view, 0);
			this.device.queue.writeBuffer(this.paramsBuffer, 0, data);
		}

		// State uniform per-phase — same value across phases, różniący się tylko phase.
		const writeState = (ph: number) => {
			const data = new ArrayBuffer(SIZEOF_SimulationState);
			const view = new DataView(data);
			serializeSimulationState({
				isPaused: params.isPaused ? 1 : 0,
				phase: ph,
				worldBounds: [params.worldBounds[0]!, params.worldBounds[1]!, params.worldBounds[2]!, params.worldBounds[3]!],
				domainOffset: [-MPM_DOMAIN / 2, -MPM_DOMAIN / 2],
				erasePos: [this.state.erasePos[0] ?? 0, this.state.erasePos[1] ?? 0],
				gravity: [params.gravity[0]!, params.gravity[1]!],
				numCommands: 0,
				numConstraints: this.state.highestConstraintIdx + 1,
				numObstacles: this.state.numObstacles,
				numQueries: 0,
				eraseActive: this.state.eraseActive ? 2 : 0,
				eraseRadiusSq: this.state.eraseRadiusSq,
				mpm_dx: MPM_DOMAIN / MPM_GRID_RES,
				mpm_invDx: MPM_GRID_RES / MPM_DOMAIN,
				mpm_gridRes: MPM_GRID_RES,
				mpm_numParticles: this.state.numMpmParticles,
				sdfResolutionX: SDF_WIDTH,
				sdfResolutionY: SDF_HEIGHT,
				sdfDirty: 0,
				jfaStep: 0,
			}, view, 0);
			this.device.queue.writeBuffer(this.stateBuffers[ph]!, 0, data);
		};
		for (let ph = 0; ph <= this.state.maxColor; ph++) writeState(ph);

		const enc = this.device.createCommandEncoder();
		const bindAt = (pass: GPUComputePassEncoder, ph: number) => {
			pass.setBindGroup(0, this.bindGroups0[ph]!);
			pass.setBindGroup(1, this.sdfBindGroup);
			pass.setBindGroup(2, this.mpmBindGroup);
			pass.setBindGroup(3, this.queryBindGroup);
		};
		const runPass = (entry: string, dispatch: number, ph: number = 0) => {
			const p = enc.beginComputePass();
			bindAt(p, ph);
			p.setPipeline(this.pipelines[entry]!);
			p.dispatchWorkgroups(dispatch);
			p.end();
		};

		// MPM erase (jednorazowo gdy aktywne).
		if (this.state.eraseActive && this.state.numMpmParticles > 0) {
			runPass("mpm_erase", Math.max(1, Math.ceil(this.state.numMpmParticles / 64)));
			this.state.eraseActive = false;
		}

		const gridDispatch = Math.max(1, Math.ceil((MPM_GRID_RES * MPM_GRID_RES) / 64));

		for (let s = 0; s < params.substeps; s++) {
			if (this.state.numMpmParticles > 0) {
				const mpmDispatch = Math.max(1, Math.ceil(this.state.numMpmParticles / 64));
				runPass("mpm_clear_grid", gridDispatch);
				runPass("mpm_p2g",        mpmDispatch);
				runPass("mpm_grid_solve", gridDispatch);
				runPass("mpm_g2p",        mpmDispatch);
			}

			runPass("integrate",    pDispatch);
			runPass("clearLambdas", cDispatch);

			// Solve constraints: kolory naprzemiennie forward/backward.
			for (let it = 0; it < (params.constraintIterations ?? 6); it++) {
				const forward = it % 2 === 0;
				const startPh = forward ? 0 : this.state.maxColor;
				const endPh   = forward ? this.state.maxColor : 0;
				const stepPh  = forward ? 1 : -1;
				for (let ph = startPh; forward ? ph <= endPh : ph >= endPh; ph += stepPh) {
					runPass("solveConstraints", cDispatch, ph);
				}
			}

			// Collisions: snap → hash → particle-particle → edge → SDF.
			// CPU-side gating dla particle/edge collisions (bools wywalone z uniform).
			for (let it = 0; it < params.collisionIterations; it++) {
				if (params.enableParticleCollisions) {
					enc.copyBufferToBuffer(
						this.particleBuffer, 0,
						this.particlesSnapBuffer, 0,
						MAX_PARTICLES * SIZEOF_Particle,
					);
					runPass("clearGrid",               64);
					runPass("buildGridSnap",           pDispatch);
					runPass("solveParticleCollisions", pDispatch);
				}
				if (params.enableEdgeCollisions) {
					runPass("solveEdgeCollisions", pDispatch);
				}
				runPass("solveCollisions", pDispatch);
			}
		}

		// Build hash on final state (queries readback).
		runPass("clearGrid", 64);
		runPass("buildGrid", pDispatch);

		// Readback particles → CPU mirror (one-frame lag).
		if (!this.isReadingBack) {
			enc.copyBufferToBuffer(this.particleBuffer, 0, this.stagingBuffer, 0, this.state.particlesBuffer.byteLength);
			this.device.queue.submit([enc.finish()]);
			this.isReadingBack = true;
			const expectedVersion = this.stateVersion;

			this.stagingBuffer.mapAsync(GPUMapMode.READ).then(() => {
				try {
					if (this.stateVersion === expectedVersion) {
						new Uint8Array(this.state.particlesBuffer).set(new Uint8Array(this.stagingBuffer.getMappedRange()));
					}
					this.stagingBuffer.unmap();
				} finally {
					this.isReadingBack = false;
				}
			}).catch(() => { this.isReadingBack = false; });
		} else {
			this.device.queue.submit([enc.finish()]);
		}
	}

	// --- Public API (proxies do PhysicsState) ---
	getParticle(idx: number)   { return deserializeParticle(this.state.particlesView, idx * SIZEOF_Particle); }
	getConstraint(idx: number) { return deserializeConstraint(this.state.constraintsView, idx * 40); }
	get particleAlloc()          { return this.state.particleAlloc; }
	get constraintAlloc()        { return this.state.constraintAlloc; }
	get activeParticleIndices()  { return this.state.activeParticleIndices; }
	get numObstacles()           { return this.state.numObstacles; }
	set numObstacles(v)          { this.state.numObstacles = v; }
	get numMpmParticles()        { return this.state.numMpmParticles; }
	set numMpmParticles(v)       { this.state.numMpmParticles = v; }
	get maxColor()               { return this.state.maxColor; }
	get highestParticleIdx()     { return this.state.highestParticleIdx; }
	get highestConstraintIdx()   { return this.state.highestConstraintIdx; }

	allocateParticles(c: number)  { return this.state.allocateParticles(c); }
	releaseParticles(i: number[]) { this.state.releaseParticles(i); }
	allocateConstraints(c: number)   { return this.state.allocateConstraints(c); }
	releaseConstraints(i: number[])  { this.state.releaseConstraints(i); }
	setConstraint(idx: number, a: number, b: number, c: number, color: number, cType: number, restValue: number, comp: number, anchor: Float32Array, breakThreshold: number = 0) {
		this.state.setConstraint(idx, a, b, c, color, cType, restValue, comp, anchor, breakThreshold);
	}
	setParticle(idx: number, pos: Float32Array, prevPos: Float32Array, mass: number, friction: number, radius: number, appearance: number = 0, flags: number = 0) {
		this.state.setParticle(idx, pos, prevPos, mass, friction, radius, appearance, flags);
	}
	updateParticlePos(idx: number, pos: Float32Array)        { this.state.updateParticlePos(idx, pos); }
	applyImpulse(idx: number, vx: number, vy: number)        { this.state.applyImpulse(idx, vx, vy); }
	updateConstraintAnchor(idx: number, x: number, y: number) { this.state.updateConstraintAnchor(idx, x, y); }
	setObstacle(idx: number, pos: Float32Array, rotation: number, shapeType: number, params: Float32Array, appearance: number = 0, flags: number = 0) {
		this.state.setObstacle(idx, pos, rotation, shapeType, params, appearance, flags);
	}
	assignColor(a: number, b: number, c: number = -1) { return this.state.assignColor(a, b, c); }

	// --- Queries ---
	queryRadius(pos: Float32Array, radius: number, mask: number = 0xFFFFFFFF, target: "xpbd" | "obstacle" | "mpm" = "xpbd") {
		return this.queries.queryRadius(pos, radius, mask, target);
	}
	raycast(origin: Float32Array, dir: Float32Array, maxDist: number, mask: number = 0xFFFFFFFF, target: "xpbd" | "obstacle" | "mpm" = "xpbd") {
		return this.queries.raycast(origin, dir, maxDist, mask, target);
	}
	ping(id: number) { return this.queries.ping(id); }
	updateQueries(p: SimulationParams) { this.queries.updateQueries(p); }

	// --- Utils ---
	spawnFluid(x: number, y: number, w: number, h: number, spacing: number, type_mat: number, color: number, mass: number, avoidExisting: boolean = true) {
		PhysicsUtils.spawnFluid(this, x, y, w, h, spacing, type_mat, color, mass, avoidExisting);
	}
	eraseMpmRadius(pos: Vec2, radius: number) { PhysicsUtils.eraseMpmRadius(this, pos, radius); }
	clearMpm() { PhysicsUtils.clearMpm(this); }
	setMpmCap(cap: number) { PhysicsUtils.setMpmCap(this, cap); }
}

// Re-exporty żeby Renderer.ts mógł nadal importować z "../physics/Physics".
export { MAX_PARTICLES, MAX_CONSTRAINTS, MAX_OBSTACLES, MPM_MAX_PARTICLES } from "../types";
export type { SimulationParams } from "../types";
