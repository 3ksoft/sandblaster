import { BOUNDS } from './constants';

export const WATER_GRID_W = 128;
export const WATER_GRID_H = 512;
export const WATER_CELL_FLOATS = 8; // u, v, pressure, density, solid, div, _pad1, _pad2

const GRID_W = WATER_GRID_W;
const GRID_H = WATER_GRID_H;

export class WaterSim {
    device: GPUDevice;
    ready = false;

    gridA!: GPUBuffer;
    gridB!: GPUBuffer;
    paramsBuffer!: GPUBuffer;
    terrainTexture!: GPUTexture;
    sampler!: GPUSampler;

    bindGroupA!: GPUBindGroup;
    bindGroupB!: GPUBindGroup;

    pipelines: Record<string, GPUComputePipeline> = {};
    renderPipeline!: GPURenderPipeline;

    brushPos = new Float32Array([0, 0]);
    brushRadius = 1.0;
    brushActive = 0;

    // Tunable sim params (exposed in DevTools).
    gravity = -9.81;
    densityDissipation = 1.0;   // 1.0 = no evaporation; water mass is conserved by advection only
    velocityDissipation = 0.995;
    pressureIterations = 50;
    brushStrength = 60.0;
    waterThreshold = 0.02;      // free-surface gate: below this a cell is "air" for the solver
    vaporBuoyancy = 8.0;        // upward accel applied to vapor
    vaporDissipation = 0.985;   // per-frame vapor fade
    renderThreshold = 0.004;    // min density to DRAW water (decoupled from sim threshold)
    vaporThreshold = 0.006;     // below this, liquid converts to vapor (≪ waterThreshold = less lossy)

    constructor(device: GPUDevice) {
        this.device = device;
    }

    async init(format: GPUTextureFormat, vpBuffer: GPUBuffer) {
        const shaderCode = await (await fetch(new URL('../physics/wgsl/water.wgsl', import.meta.url))).text();
        const mod = this.device.createShaderModule({ label: 'Water_Shader_Module', code: shaderCode });

        const cellSize = 32;
        const totalSize = GRID_W * GRID_H * cellSize;

        this.gridA = this.device.createBuffer({ label: 'Water_Grid_A', size: totalSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
        this.gridB = this.device.createBuffer({ label: 'Water_Grid_B', size: totalSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
        this.paramsBuffer = this.device.createBuffer({ label: 'Water_Params', size: 144, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

        this.sampler = this.device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
        this.terrainTexture = this.device.createTexture({ size: [1, 1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
        this.device.queue.writeTexture({ texture: this.terrainTexture }, new Uint8Array([0, 0, 0, 0]), { bytesPerRow: 4 }, [1, 1]);

        this.createBindGroups();

        const bgl = this.device.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE | GPUShaderStage.FRAGMENT | GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
                { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 2, visibility: GPUShaderStage.COMPUTE | GPUShaderStage.FRAGMENT | GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
                { binding: 3, visibility: GPUShaderStage.COMPUTE, texture: {} },
                { binding: 4, visibility: GPUShaderStage.COMPUTE, sampler: {} }
            ]
        });

        const layout = this.device.createPipelineLayout({ bindGroupLayouts: [bgl] });

        const createCompute = (entry: string) => this.device.createComputePipeline({
            label: `Water_Pipe_${entry}`, layout, compute: { module: mod, entryPoint: entry }
        });

        this.pipelines['voxelize'] = createCompute('voxelize');
        this.pipelines['advect'] = createCompute('advect');
        this.pipelines['applyForces'] = createCompute('applyForces');
        this.pipelines['computeDivergence'] = createCompute('computeDivergence');
        this.pipelines['pressureSolve'] = createCompute('pressureSolve');
        this.pipelines['subtractGradient'] = createCompute('subtractGradient');

        const targets: any = [{ format, blend: { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } } }];
        this.renderPipeline = this.device.createRenderPipeline({
            layout,
            vertex: { module: mod, entryPoint: 'vs_water' },
            fragment: { module: mod, entryPoint: 'fs_water', targets },
            primitive: { topology: 'triangle-list' }
        });

        this.ready = true;
    }

    private createBindGroups() {
        const bgl = this.device.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE | GPUShaderStage.FRAGMENT | GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
                { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 2, visibility: GPUShaderStage.COMPUTE | GPUShaderStage.FRAGMENT | GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
                { binding: 3, visibility: GPUShaderStage.COMPUTE, texture: {} },
                { binding: 4, visibility: GPUShaderStage.COMPUTE, sampler: {} }
            ]
        });

        this.bindGroupA = this.device.createBindGroup({
            layout: bgl,
            entries: [
                { binding: 0, resource: { buffer: this.gridA } },
                { binding: 1, resource: { buffer: this.gridB } },
                { binding: 2, resource: { buffer: this.paramsBuffer } },
                { binding: 3, resource: this.terrainTexture.createView() },
                { binding: 4, resource: this.sampler }
            ]
        });

        this.bindGroupB = this.device.createBindGroup({
            layout: bgl,
            entries: [
                { binding: 0, resource: { buffer: this.gridB } },
                { binding: 1, resource: { buffer: this.gridA } },
                { binding: 2, resource: { buffer: this.paramsBuffer } },
                { binding: 3, resource: this.terrainTexture.createView() },
                { binding: 4, resource: this.sampler }
            ]
        });
    }

    setBrush(x: number, y: number, radius: number, active: number) {
        this.brushPos.set([x, y]);
        this.brushRadius = radius;
        this.brushActive = active;
    }

    updateTerrainTexture(canvas: OffscreenCanvas) {
        if (!this.terrainTexture || this.terrainTexture.width !== canvas.width || this.terrainTexture.height !== canvas.height) {
            if (this.terrainTexture) this.terrainTexture.destroy();
            this.terrainTexture = this.device.createTexture({
                size: [canvas.width, canvas.height, 1],
                format: 'rgba8unorm',
                usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT
            });
            this.createBindGroups();
        }
        this.device.queue.copyExternalImageToTexture({ source: canvas }, { texture: this.terrainTexture }, [canvas.width, canvas.height]);
    }

    step(viewProj: Float32Array) {
        if (!this.ready) return;

        // WaterParams layout (36 f32 = 144 B). Matches struct in water.wgsl.
        const params = new Float32Array(36);
        const u32 = new Uint32Array(params.buffer);
        params[0] = 1/60;
        params[1] = this.gravity;
        params[2] = this.densityDissipation;
        params[3] = this.velocityDissipation;
        params.set(viewProj, 4);                                                       // 4..19
        params.set([-BOUNDS.width/2, -BOUNDS.height/2, BOUNDS.width/2, BOUNDS.height/2], 20); // 20..23
        u32[24] = GRID_W;
        u32[25] = GRID_H;
        params.set(this.brushPos, 26);                                                 // 26..27
        params[28] = this.brushRadius;
        u32[29] = this.brushActive;
        params[30] = this.waterThreshold;
        params[31] = this.brushStrength;
        params[32] = this.vaporBuoyancy;
        params[33] = this.vaporDissipation;
        params[34] = this.renderThreshold;
        params[35] = this.vaporThreshold;

        this.device.queue.writeBuffer(this.paramsBuffer, 0, params);

        const enc = this.device.createCommandEncoder({ label: 'Water_Step' });
        const dispatch = (pipelineName: string, readA: boolean) => {
            const pass = enc.beginComputePass();
            pass.setPipeline(this.pipelines[pipelineName]!);
            pass.setBindGroup(0, readA ? this.bindGroupA : this.bindGroupB);
            pass.dispatchWorkgroups(GRID_W / 16, GRID_H / 16);
            pass.end();
        };

        dispatch('voxelize', true);
        enc.copyBufferToBuffer(this.gridB, 0, this.gridA, 0, GRID_W * GRID_H * 32);

        dispatch('advect', true);
        enc.copyBufferToBuffer(this.gridB, 0, this.gridA, 0, GRID_W * GRID_H * 32);

        dispatch('applyForces', true);
        enc.copyBufferToBuffer(this.gridB, 0, this.gridA, 0, GRID_W * GRID_H * 32);

        dispatch('computeDivergence', true);
        enc.copyBufferToBuffer(this.gridB, 0, this.gridA, 0, GRID_W * GRID_H * 32);

        let readA = true;
        for (let i = 0; i < this.pressureIterations; i++) {
            const pass = enc.beginComputePass();
            pass.setPipeline(this.pipelines['pressureSolve']!);
            pass.setBindGroup(0, readA ? this.bindGroupA : this.bindGroupB);
            pass.dispatchWorkgroups(GRID_W / 16, GRID_H / 16);
            pass.end();
            readA = !readA;
        }

        if (!readA) {
            enc.copyBufferToBuffer(this.gridB, 0, this.gridA, 0, GRID_W * GRID_H * 32);
        }

        dispatch('subtractGradient', true);
        enc.copyBufferToBuffer(this.gridB, 0, this.gridA, 0, GRID_W * GRID_H * 32);

        this.device.queue.submit([enc.finish()]);
    }

    render(pass: GPURenderPassEncoder) {
        if (!this.ready) return;
        pass.setPipeline(this.renderPipeline);
        pass.setBindGroup(0, this.bindGroupA);
        pass.draw(6, 1, 0, 0);
    }
}
