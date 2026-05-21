import { PhysicsState } from './PhysicsState';
import { PhysicsQueries } from './PhysicsQueries';
import { PhysicsUtils } from './PhysicsUtils';
import { type SimulationParams, MPM_MAX_PARTICLES, MPM_GRID_RES, MPM_DOMAIN, MAX_COLORS, PARTICLE_STRIDE } from './types';
export * from './types';
import { shaderCode } from './wgsl';
import type { Vec2 } from '@/core/types';
import { deserializeParticle, deserializeConstraint, serializeSimulationParams, SIZEOF_MpmParticle, SIZEOF_SimulationParams } from './Codec';

export class Physics {
    device: GPUDevice;
    ready = false;

    state = new PhysicsState();
    queries = new PhysicsQueries(this);
    stateVersion = 0;

    // GPU Buffers
    particleBuffer!: GPUBuffer;
    particleSnapBuffer!: GPUBuffer;
    constraintBuffer!: GPUBuffer;
    obstacleBuffer!: GPUBuffer;
    commandBuffer!: GPUBuffer;
    gridBuffer!: GPUBuffer;
    nextNodeBuffer!: GPUBuffer;
    stagingBuffer!: GPUBuffer;
    queryBuffer!: GPUBuffer;
    queryResultBuffer!: GPUBuffer;
    queryStagingBuffer!: GPUBuffer;
    physicsDataBuffer!: GPUBuffer;
    private mpmUploadedCount = 0; 

    paramsBuffers: GPUBuffer[] = [];
    bindGroups: GPUBindGroup[] = [];
    pipelines: Record<string, GPUComputePipeline> = {};
    isReadingBack = false;

    constructor(device: GPUDevice) {
        this.device = device;
    }

    async init() {
        const shaderModule = this.device.createShaderModule({ code: shaderCode });

        this.particleBuffer = this.device.createBuffer({
            label: 'Physics_Particles',
            size: this.state.particlesBuffer.byteLength,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC
        });

        this.particleSnapBuffer = this.device.createBuffer({
            label: 'Physics_Particles_Snap',
            size: this.state.particlesBuffer.byteLength,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });

        this.constraintBuffer = this.device.createBuffer({
            label: 'Physics_Constraints',
            size: this.state.constraintsBuffer.byteLength,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });

        this.obstacleBuffer = this.device.createBuffer({
            label: 'Physics_Obstacles',
            size: this.state.obstaclesBuffer.byteLength,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });

        this.commandBuffer = this.device.createBuffer({
            label: 'Physics_Commands_Dummy',
            size: 48,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });

        this.gridBuffer = this.device.createBuffer({
            label: 'Physics_Grid',
            size: 4096 * 4,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });

        this.nextNodeBuffer = this.device.createBuffer({
            size: this.state.particleAlloc.length * 4,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });

        this.stagingBuffer = this.device.createBuffer({
            size: this.state.particlesBuffer.byteLength,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST
        });

        this.queryBuffer = this.device.createBuffer({
            size: 128 * 64, 
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });

        this.queryResultBuffer = this.device.createBuffer({
            size: 128 * 104, 
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC
        });

        this.queryStagingBuffer = this.device.createBuffer({
            size: 128 * 104,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST
        });

        // PhysicsData buffer size is derived from the struct in helpers.wgsl so it scales with
        // MPM_GRID_RES automatically. The WGSL mpm_grid/mpm_solid array lengths are compile-time
        // constants that must equal MPM_GRID_RES² — assert that they match before we allocate.
        const mpmGridCells = MPM_GRID_RES * MPM_GRID_RES;
        const XPBD_FORCES_LEN = 114688; // 2 atomic<i32> per particle slot, fixed
        const MPM_GRID_NODE_BYTES = 24; // 6 × atomic<u32>
        const TERRAIN_SDF_LEN = 131072; // 256x512
        const JFA_SEEDS_LEN = 131072;
        const physicsDataSize =
            XPBD_FORCES_LEN * 4 +
            MPM_MAX_PARTICLES * SIZEOF_MpmParticle +
            mpmGridCells * MPM_GRID_NODE_BYTES +
            TERRAIN_SDF_LEN * 4 +
            JFA_SEEDS_LEN * 8 * 2;
        this.physicsDataBuffer = this.device.createBuffer({
            label: 'Physics_Data',
            size: physicsDataSize,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC
        });

        const bgl = this.device.createBindGroupLayout({
            label: 'Physics_BindGroupLayout',
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },            
                { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },            
                { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },            
                { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },            
                { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },  
                { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },            
                { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },            
                { binding: 7, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },  
                { binding: 8, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },            
                { binding: 9, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },   
                { binding: 10, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } }            
            ]
        });

        for (let i = 0; i < MAX_COLORS; i++) {
            const pBuf = this.device.createBuffer({ label: `Physics_Params_Phase_${i}`, size: SIZEOF_SimulationParams, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
            this.paramsBuffers.push(pBuf);

            this.bindGroups.push(this.device.createBindGroup({
                label: `Physics_BindGroup_Phase_${i}`,
                layout: bgl,
                entries: [
                    { binding: 0, resource: { buffer: this.particleBuffer } },
                    { binding: 1, resource: { buffer: this.constraintBuffer } },
                    { binding: 2, resource: { buffer: this.obstacleBuffer } },
                    { binding: 3, resource: { buffer: pBuf } },
                    { binding: 4, resource: { buffer: this.commandBuffer } },
                    { binding: 5, resource: { buffer: this.gridBuffer } },
                    { binding: 6, resource: { buffer: this.nextNodeBuffer } },
                    { binding: 7, resource: { buffer: this.queryBuffer } },
                    { binding: 8, resource: { buffer: this.queryResultBuffer } },
                    { binding: 9, resource: { buffer: this.particleSnapBuffer } },
                    { binding: 10, resource: { buffer: this.physicsDataBuffer } }
                ]
            }));
        }

        const layout = this.device.createPipelineLayout({ bindGroupLayouts: [bgl] });
        const maskBgl = this.device.createBindGroupLayout({
            label: 'Physics_Mask_BindGroupLayout',
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } }
            ]
        });
        const sdfLayout = this.device.createPipelineLayout({ bindGroupLayouts: [bgl, maskBgl] });

        const createPipe = (entry: string, pipeLayout = layout) =>
            this.device.createComputePipeline({ label: `Physics_Pipeline_${entry}`, layout: pipeLayout, compute: { module: shaderModule, entryPoint: entry } });

        [
            'processCommands',
            'mpm_erase',
            'clearLambdas',
            'clearGrid',
            'buildGrid',
            'buildGridSnap',
            'integrate',
            'solveConstraints',
            'solveCollisions',
            'solveParticleCollisions',
            'solveEdgeCollisions',
            'processQueries',
            'mpm_clear_grid',
            'mpm_p2g',
            'mpm_grid_solve',
            'mpm_g2p',
            'coupled_collision'
        ].forEach(e => {
            this.pipelines[e] = createPipe(e);
        });

        this.pipelines['sdf_init'] = createPipe('sdf_init', sdfLayout);
        this.pipelines['sdf_step_to_ping'] = createPipe('sdf_step_to_ping', layout);
        this.pipelines['sdf_step_to_pong'] = createPipe('sdf_step_to_pong', layout);
        this.pipelines['sdf_finalize'] = createPipe('sdf_finalize', sdfLayout);

        this.ready = true;
    }

    setTerrainSDF(sdfData: Float32Array) {
        if (!this.ready) return;
        const offset = 458752 + (MPM_MAX_PARTICLES * SIZEOF_MpmParticle) + (MPM_GRID_RES * MPM_GRID_RES * 24);
        this.device.queue.writeBuffer(this.physicsDataBuffer, offset, sdfData);
    }

    private sdfBindGroup: GPUBindGroup | null = null;
    private lastSdfTexture: GPUTexture | null = null;

    rebuildSDF(maskTexture: GPUTexture) {
        if (!this.ready) return;

        if (this.lastSdfTexture !== maskTexture || !this.sdfBindGroup) {
            this.lastSdfTexture = maskTexture;
            const maskBgl = this.device.createBindGroupLayout({
                label: 'Physics_Mask_BindGroupLayout_Temp',
                entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } }]
            });
            this.sdfBindGroup = this.device.createBindGroup({
                layout: maskBgl,
                entries: [{ binding: 0, resource: maskTexture.createView() }]
            });
        }

        const enc = this.device.createCommandEncoder();

        const passInit = enc.beginComputePass();
        passInit.setBindGroup(0, this.bindGroups[0]!);
        passInit.setBindGroup(1, this.sdfBindGroup);
        passInit.setPipeline(this.pipelines['sdf_init']!);
        passInit.dispatchWorkgroups(16, 32);
        passInit.end();

        let step = 256;
        let ping = true;
        while (step >= 1) {
            const stepBuffer = new Uint32Array([step]);
            this.device.queue.writeBuffer(this.paramsBuffers[0]!, 128, stepBuffer);

            const passStep = enc.beginComputePass();
            passStep.setBindGroup(0, this.bindGroups[0]!);
            passStep.setPipeline(this.pipelines[ping ? 'sdf_step_to_ping' : 'sdf_step_to_pong']!);
            passStep.dispatchWorkgroups(16, 32);
            passStep.end();

            ping = !ping;
            step /= 2;
        }

        const passFinal = enc.beginComputePass();
        passFinal.setBindGroup(0, this.bindGroups[0]!);
        passFinal.setBindGroup(1, this.sdfBindGroup);
        passFinal.setPipeline(this.pipelines['sdf_finalize']!);
        passFinal.dispatchWorkgroups(16, 32);
        passFinal.end();

        this.device.queue.submit([enc.finish()]);
    }

    step(params: SimulationParams) {
        if (!this.ready) return;

        this.device.queue.writeBuffer(this.particleBuffer, 0, this.state.particlesBuffer);
        this.device.queue.writeBuffer(this.constraintBuffer, 0, this.state.constraintsBuffer);
        this.device.queue.writeBuffer(this.obstacleBuffer, 0, this.state.obstaclesBuffer);

        if (this.state.numMpmParticles < this.mpmUploadedCount) {
            this.mpmUploadedCount = 0;
        }
        if (this.state.numMpmParticles > this.mpmUploadedCount) {
            const start = this.mpmUploadedCount;
            const count = this.state.numMpmParticles - start;
            const STRIDE = 80;
            this.device.queue.writeBuffer(this.physicsDataBuffer, 458752 + start * STRIDE, this.state.mpmParticlesBuffer, start * STRIDE, count * STRIDE);
            this.mpmUploadedCount = this.state.numMpmParticles;
        }

        // Re-upload slots recycled by the MPM ring buffer (cap mode). These sit
        // below numMpmParticles so the incremental upload above skips them.
        if (this.state.mpmDirtySlots.length > 0) {
            const STRIDE = 80;
            for (const idx of this.state.mpmDirtySlots) {
                this.device.queue.writeBuffer(this.physicsDataBuffer, 458752 + idx * STRIDE, this.state.mpmParticlesBuffer, idx * STRIDE, STRIDE);
            }
            this.state.mpmDirtySlots.length = 0;
        }

        const pDispatch = Math.max(1, Math.ceil((this.state.highestParticleIdx + 1) / 64));
        const cDispatch = Math.max(1, Math.ceil((this.state.highestConstraintIdx + 1) / 64));

        const subDt = params.substeps > 0 ? (params.dt / params.substeps) : params.dt;

        const writeParams = (ph: number) => {
            const data = new ArrayBuffer(SIZEOF_SimulationParams);
            const view = new DataView(data);
            serializeSimulationParams({
                dt: subDt,
                substeps: params.substeps,
                gravity: [params.gravity[0]!, params.gravity[1]!],
                worldBounds: [params.worldBounds[0]!, params.worldBounds[1]!, params.worldBounds[2]!, params.worldBounds[3]!],
                collisionIterations: params.collisionIterations,
                numObstacles: this.state.numObstacles,
                isPaused: params.isPaused ? 1 : 0,
                phase: ph,
                numCommands: 0,
                domainOffset: [-MPM_DOMAIN / 2, -MPM_DOMAIN / 2],
                numQueries: 0,
                mpm_dx: MPM_DOMAIN / MPM_GRID_RES,
                mpm_invDx: MPM_GRID_RES / MPM_DOMAIN,
                mpm_gridRes: MPM_GRID_RES,
                mpm_numParticles: this.state.numMpmParticles,
                eraseActive: this.state.eraseActive ? 2 : 0, // 2 indicates ignite/thermal activation
                eraseRadiusSq: this.state.eraseRadiusSq,
                erasePos: [this.state.erasePos[0] ?? 0, this.state.erasePos[1] ?? 0],
                mpm_damping: params.mpmDamping ?? 1.0,
                numConstraints: this.state.highestConstraintIdx + 1,
                globalDamping: params.globalDamping ?? 0.995,
                enableParticleCollisions: params.enableParticleCollisions ? 1 : 0,
                enableEdgeCollisions: params.enableEdgeCollisions ?? false ? 1 : 0,
                mpmDrag: params.mpmDrag ?? 250.0,
                buoyancyMethane: params.buoyancyMethane ?? 15.0,
                buoyancyFlame: params.buoyancyFlame ?? 38.0,
                flameExpansion: params.flameExpansion ?? 180.0,
                flameBurnout: params.flameBurnout ?? 0.08,
            }, view, 0);
            this.device.queue.writeBuffer(this.paramsBuffers[ph]!, 0, data);
        };

        for (let ph = 0; ph <= this.state.maxColor; ph++) writeParams(ph);

        const enc = this.device.createCommandEncoder();

        if (this.state.eraseActive && this.state.numMpmParticles > 0) {
            const pErase = enc.beginComputePass();
            pErase.setBindGroup(0, this.bindGroups[0]!);
            pErase.setPipeline(this.pipelines['mpm_erase']!);
            pErase.dispatchWorkgroups(Math.max(1, Math.ceil(this.state.numMpmParticles / 64)));
            pErase.end();
            this.state.eraseActive = false;
        }

        for (let s = 0; s < params.substeps; s++) {
            if (this.state.numMpmParticles > 0) {
                const mpmDispatch = Math.max(1, Math.ceil(this.state.numMpmParticles / 64));
                const gridDispatch = Math.max(1, Math.ceil((MPM_GRID_RES * MPM_GRID_RES) / 64));

                const pMpmClear = enc.beginComputePass();
                pMpmClear.setBindGroup(0, this.bindGroups[0]!);
                pMpmClear.setPipeline(this.pipelines['mpm_clear_grid']!);
                pMpmClear.dispatchWorkgroups(gridDispatch);
                pMpmClear.end();

                const pMpmP2G = enc.beginComputePass();
                pMpmP2G.setBindGroup(0, this.bindGroups[0]!);
                pMpmP2G.setPipeline(this.pipelines['mpm_p2g']!);
                pMpmP2G.dispatchWorkgroups(mpmDispatch);
                pMpmP2G.end();

                const pMpmSolve = enc.beginComputePass();
                pMpmSolve.setBindGroup(0, this.bindGroups[0]!);
                pMpmSolve.setPipeline(this.pipelines['mpm_grid_solve']!);
                pMpmSolve.dispatchWorkgroups(gridDispatch);
                pMpmSolve.end();

                const pMpmG2P = enc.beginComputePass();
                pMpmG2P.setBindGroup(0, this.bindGroups[0]!);
                pMpmG2P.setPipeline(this.pipelines['mpm_g2p']!);
                pMpmG2P.dispatchWorkgroups(mpmDispatch);
                pMpmG2P.end();
            }

            const pInt = enc.beginComputePass();
            pInt.setBindGroup(0, this.bindGroups[0]!);
            pInt.setPipeline(this.pipelines['integrate']!);
            pInt.dispatchWorkgroups(pDispatch);
            pInt.end();

            const pClearL = enc.beginComputePass();
            pClearL.setBindGroup(0, this.bindGroups[0]!);
            pClearL.setPipeline(this.pipelines['clearLambdas']!);
            pClearL.dispatchWorkgroups(cDispatch);
            pClearL.end();

            for (let it = 0; it < params.constraintIterations; it++) {
                const forward = it % 2 === 0;
                const startPh = forward ? 0 : this.state.maxColor;
                const endPh = forward ? this.state.maxColor : 0;
                const step = forward ? 1 : -1;

                for (let ph = startPh; forward ? ph <= endPh : ph >= endPh; ph += step) {
                    const pConstr = enc.beginComputePass();
                    pConstr.setBindGroup(0, this.bindGroups[ph]!);
                    pConstr.setPipeline(this.pipelines['solveConstraints']!);
                    pConstr.dispatchWorkgroups(cDispatch);
                    pConstr.end();
                }
            }

            for (let it = 0; it < params.collisionIterations; it++) {
                enc.copyBufferToBuffer(this.particleBuffer, 0, this.particleSnapBuffer, 0, this.state.particlesBuffer.byteLength);

                const pGridClear = enc.beginComputePass();
                pGridClear.setBindGroup(0, this.bindGroups[0]!);
                pGridClear.setPipeline(this.pipelines['clearGrid']!);
                pGridClear.dispatchWorkgroups(64); 
                pGridClear.end();

                const pGridBuildSnap = enc.beginComputePass();
                pGridBuildSnap.setBindGroup(0, this.bindGroups[0]!);
                pGridBuildSnap.setPipeline(this.pipelines['buildGridSnap']!);
                pGridBuildSnap.dispatchWorkgroups(pDispatch);
                pGridBuildSnap.end();

                const pPColl = enc.beginComputePass();
                pPColl.setBindGroup(0, this.bindGroups[0]!);
                pPColl.setPipeline(this.pipelines['solveParticleCollisions']!);
                pPColl.dispatchWorkgroups(pDispatch);
                pPColl.end();

                const pEdge = enc.beginComputePass();
                pEdge.setBindGroup(0, this.bindGroups[0]!);
                pEdge.setPipeline(this.pipelines['solveEdgeCollisions']!);
                pEdge.dispatchWorkgroups(pDispatch);
                pEdge.end();

                const pColl = enc.beginComputePass();
                pColl.setBindGroup(0, this.bindGroups[0]!);
                pColl.setPipeline(this.pipelines['solveCollisions']!);
                pColl.dispatchWorkgroups(pDispatch);
                pColl.end();
            }
        }

        {
            const pGridClear = enc.beginComputePass();
            pGridClear.setBindGroup(0, this.bindGroups[0]!);
            pGridClear.setPipeline(this.pipelines['clearGrid']!);
            pGridClear.dispatchWorkgroups(64);
            pGridClear.end();

            const pGridBuild = enc.beginComputePass();
            pGridBuild.setBindGroup(0, this.bindGroups[0]!);
            pGridBuild.setPipeline(this.pipelines['buildGrid']!);
            pGridBuild.dispatchWorkgroups(pDispatch);
            pGridBuild.end();
        }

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

    getParticle(idx: number) { return deserializeParticle(this.state.particlesView, idx * 32); }
    getConstraint(idx: number) { return deserializeConstraint(this.state.constraintsView, idx * 40); }
    get particleAlloc() { return this.state.particleAlloc; }
    get constraintAlloc() { return this.state.constraintAlloc; }
    get activeParticleIndices() { return this.state.activeParticleIndices; }
    
    get numObstacles() { return this.state.numObstacles; }
    set numObstacles(v) { this.state.numObstacles = v; }
    
    get numMpmParticles() { return this.state.numMpmParticles; }
    set numMpmParticles(v) { this.state.numMpmParticles = v; }

    get maxColor() { return this.state.maxColor; }
    get highestParticleIdx() { return this.state.highestParticleIdx; }
    get highestConstraintIdx() { return this.state.highestConstraintIdx; }

    allocateParticles(c: number) { return this.state.allocateParticles(c); }
    releaseParticles(i: number[]) { this.state.releaseParticles(i); }
    allocateConstraints(c: number) { return this.state.allocateConstraints(c); }
    releaseConstraints(i: number[]) { this.state.releaseConstraints(i); }
    setConstraint(idx: number, a: number, b: number, c: number, color: number, cType: number, restValue: number, comp: number, anchor: Float32Array, breakThreshold: number = 0) {
        this.state.setConstraint(idx, a, b, c, color, cType, restValue, comp, anchor, breakThreshold);
    }
    setParticle(idx: number, pos: Float32Array, prevPos: Float32Array, mass: number, friction: number, radius: number, appearance: number = 0, flags: number = 0) { 
        this.state.setParticle(idx, pos, prevPos, mass, friction, radius, appearance, flags); 
    }
    updateParticlePos(idx: number, pos: Float32Array) { this.state.updateParticlePos(idx, pos); }
    applyImpulse(idx: number, vx: number, vy: number) { this.state.applyImpulse(idx, vx, vy); }
    updateConstraintAnchor(idx: number, x: number, y: number) { this.state.updateConstraintAnchor(idx, x, y); }
    setObstacle(idx: number, pos: Float32Array, rotation: number, shapeType: number, params: Float32Array, appearance: number = 0, flags: number = 0) {
        this.state.setObstacle(idx, pos, rotation, shapeType, params, appearance, flags);
    }
    assignColor(a: number, b: number, c: number = -1) { return this.state.assignColor(a, b, c); }

    queryRadius(pos: Float32Array, radius: number, mask: number = 0xFFFFFFFF, target: 'xpbd' | 'obstacle' | 'mpm' = 'xpbd') { return this.queries.queryRadius(pos, radius, mask, target); }
    raycast(origin: Float32Array, dir: Float32Array, maxDist: number, mask: number = 0xFFFFFFFF, target: 'xpbd' | 'obstacle' | 'mpm' = 'xpbd') { return this.queries.raycast(origin, dir, maxDist, mask, target); }
    ping(id: number) { return this.queries.ping(id); }
    updateQueries(p: SimulationParams) { this.queries.updateQueries(p); }

    findAnchor(pos: Vec2, ignoreIndices: number[] = []) { return PhysicsUtils.findAnchor(this, pos, ignoreIndices); }
    spawnFluid(x: number, y: number, w: number, h: number, spacing: number, type_mat: number, color: number, mass: number, bulk: number, gamma: number, avoidExisting: boolean = true) { PhysicsUtils.spawnFluid(this, x, y, w, h, spacing, type_mat, color, mass, bulk, gamma, avoidExisting); }
    eraseMpmRadius(pos: Vec2, radius: number) { PhysicsUtils.eraseMpmRadius(this, pos, radius); }
    clearMpm() { PhysicsUtils.clearMpm(this); }

    // Cap the live MPM particle count; spawning past the cap recycles the oldest
    // particle (FIFO). cap <= 0 disables the cap (unbounded up to MPM_MAX_PARTICLES).
    setMpmCap(cap: number) { this.state.mpmCap = Math.min(Math.max(0, cap | 0), MPM_MAX_PARTICLES); }
}
