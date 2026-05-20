import { BOUNDS } from './constants';

const GRID_W = 128;
const GRID_H = 512;

export class GasSim {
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
    brushType = 0; // 0: inactive, 1: add_methane, 2: ignite

    constructor(device: GPUDevice) {
        this.device = device;
    }

    async init(format: GPUTextureFormat, vpBuffer: GPUBuffer) {
        const shaderCode = await (await fetch(new URL('../physics/wgsl/gas.wgsl', import.meta.url))).text();
        const mod = this.device.createShaderModule({ label: 'Gas_Shader_Module', code: shaderCode });

        const cellSize = 48; // struct GasCell is 48 bytes (12 floats)
        const totalSize = GRID_W * GRID_H * cellSize;

        this.gridA = this.device.createBuffer({ label: 'Gas_Grid_A', size: totalSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
        this.gridB = this.device.createBuffer({ label: 'Gas_Grid_B', size: totalSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
        this.paramsBuffer = this.device.createBuffer({ label: 'Gas_Params', size: 144, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

        this.sampler = this.device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
        this.terrainTexture = this.device.createTexture({ size: [1, 1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
        this.device.queue.writeTexture({ texture: this.terrainTexture }, new Uint8Array([0, 0, 0, 0]), { bytesPerRow: 4 }, [1, 1]);

        // Pre-populate grid with ambient oxygen (o2 = 0.28), temp (293.15K) and solid=1 (gas).
        // Layout matches GasCell in gas.wgsl: density, pressure, temp, div, o2, ch4, co2, h2o, vel_x, vel_y, solid, _pad2.
        const initialData = new Float32Array(GRID_W * GRID_H * 12);
        for (let i = 0; i < GRID_W * GRID_H; i++) {
            const off = i * 12;
            initialData[off] = 1.2;        // density
            initialData[off + 2] = 293.15; // temp
            initialData[off + 4] = 0.28;   // o2
            initialData[off + 10] = 1.0;   // solid = 1.0 (gas, not rock) — voxelize will refine each frame
        }
        this.device.queue.writeBuffer(this.gridA, 0, initialData.buffer);
        this.device.queue.writeBuffer(this.gridB, 0, initialData.buffer);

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
            label: `Gas_Pipe_${entry}`, layout, compute: { module: mod, entryPoint: entry }
        });

        this.pipelines['voxelize'] = createCompute('voxelize');
        this.pipelines['advect'] = createCompute('advect');
        this.pipelines['updateState'] = createCompute('updateState');
        this.pipelines['applyForces'] = createCompute('applyForces');
        this.pipelines['computeDivergence'] = createCompute('computeDivergence');
        this.pipelines['pressureSolve'] = createCompute('pressureSolve');
        this.pipelines['subtractGradient'] = createCompute('subtractGradient');

        const targets: any = [{ format, blend: { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } } }];
        this.renderPipeline = this.device.createRenderPipeline({
            layout,
            vertex: { module: mod, entryPoint: 'vs_gas' },
            fragment: { module: mod, entryPoint: 'fs_gas', targets },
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

    setBrush(x: number, y: number, radius: number, type: number) {
        this.brushPos.set([x, y]);
        this.brushRadius = radius;
        this.brushType = type;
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

        // Struct size: 144 bytes (36 f32). Layout matches GasParams in gas.wgsl.
        const params = new Float32Array(36);
        const u32view = new Uint32Array(params.buffer);
        params[0] = 1/60;             // dt
        params[1] = 0.02;             // buoyancyThermal
        params[2] = 20.0;             // buoyancySpecies
        params[3] = 293.15;           // ambientTemp
        params[4] = 853.15;           // ignitionTemp
        params[5] = 12.0;             // reactionRate
        params[6] = 200.0;            // heatRelease
        params[7] = 1e-5;             // minGasDensity
        params.set(viewProj, 8);      // viewProj mat4 (offsets 32..96)
        params.set([-BOUNDS.width/2, -BOUNDS.height/2, BOUNDS.width/2, BOUNDS.height/2], 24); // worldBounds (offsets 96..112)
        u32view[28] = GRID_W;         // gridWidth (offset 112)
        u32view[29] = GRID_H;         // gridHeight (offset 116)
        params.set(this.brushPos, 30); // brushPos vec2 (offsets 120..128)
        params[32] = this.brushRadius; // brushRadius (offset 128)
        u32view[33] = this.brushType; // brushType (offset 132)

        this.device.queue.writeBuffer(this.paramsBuffer, 0, params);

        const enc = this.device.createCommandEncoder({ label: 'Gas_Step' });
        const dispatch = (pipelineName: string, readA: boolean) => {
            const pass = enc.beginComputePass();
            pass.setPipeline(this.pipelines[pipelineName]!);
            pass.setBindGroup(0, readA ? this.bindGroupA : this.bindGroupB);
            pass.dispatchWorkgroups(GRID_W / 16, GRID_H / 16);
            pass.end();
        };

        dispatch('voxelize', true);
        enc.copyBufferToBuffer(this.gridB, 0, this.gridA, 0, GRID_W * GRID_H * 48);

        dispatch('advect', true);
        enc.copyBufferToBuffer(this.gridB, 0, this.gridA, 0, GRID_W * GRID_H * 48);

        dispatch('updateState', true);
        enc.copyBufferToBuffer(this.gridB, 0, this.gridA, 0, GRID_W * GRID_H * 48);

        dispatch('applyForces', true);
        enc.copyBufferToBuffer(this.gridB, 0, this.gridA, 0, GRID_W * GRID_H * 48);

        dispatch('computeDivergence', true);
        enc.copyBufferToBuffer(this.gridB, 0, this.gridA, 0, GRID_W * GRID_H * 48);

        let readA = true;
        for (let i = 0; i < 40; i++) {
            const pass = enc.beginComputePass();
            pass.setPipeline(this.pipelines['pressureSolve']!);
            pass.setBindGroup(0, readA ? this.bindGroupA : this.bindGroupB);
            pass.dispatchWorkgroups(GRID_W / 16, GRID_H / 16);
            pass.end();
            readA = !readA;
        }

        if (!readA) {
            enc.copyBufferToBuffer(this.gridB, 0, this.gridA, 0, GRID_W * GRID_H * 48);
        }

        dispatch('subtractGradient', true);
        enc.copyBufferToBuffer(this.gridB, 0, this.gridA, 0, GRID_W * GRID_H * 48);

        this.device.queue.submit([enc.finish()]);
    }

    render(pass: GPURenderPassEncoder) {
        if (!this.ready) return;
        pass.setPipeline(this.renderPipeline);
        pass.setBindGroup(0, this.bindGroupA);
        pass.draw(6, 1, 0, 0);
    }
}
