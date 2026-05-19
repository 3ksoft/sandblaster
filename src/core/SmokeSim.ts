import { BOUNDS, PHYSICS_CONFIG } from './constants';
import { world } from './ecs';

const GRID_RES = 512;

export class SmokeSim {
    device: GPUDevice;
    gridA!: GPUBuffer;
    gridB!: GPUBuffer;
    pressureA!: GPUBuffer;
    pressureB!: GPUBuffer;
    divergenceBuffer!: GPUBuffer;
    paramsBuffer!: GPUBuffer;
    emitterBuffer!: GPUBuffer;

    bindGroupA!: GPUBindGroup;
    bindGroupB!: GPUBindGroup;
    bindGroupJacobiA!: GPUBindGroup;
    bindGroupJacobiB!: GPUBindGroup;
    
    pipelines: Record<string, GPUComputePipeline> = {};
    bgl!: GPUBindGroupLayout;

    constructor(device: GPUDevice) {
        this.device = device;
    }

    async init(requiredBgl: GPUBindGroupLayout) {
        if (!requiredBgl) throw new Error("SmokeSim needs shared layout");
        this.bgl = requiredBgl;

        const shaderCode = await (await fetch(new URL('../render/smoke.wgsl', import.meta.url))).text();
        const module = this.device.createShaderModule({ label: 'Smoke_Module', code: shaderCode });

        const gridSize = GRID_RES * GRID_RES * 16;
        const scalarSize = GRID_RES * GRID_RES * 4;
        
        this.gridA = this.device.createBuffer({ label: 'Smoke_GridA', size: gridSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
        this.gridB = this.device.createBuffer({ label: 'Smoke_GridB', size: gridSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
        this.pressureA = this.device.createBuffer({ label: 'Smoke_PresA', size: scalarSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
        this.pressureB = this.device.createBuffer({ label: 'Smoke_PresB', size: scalarSize, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
        this.divergenceBuffer = this.device.createBuffer({ label: 'Smoke_Div', size: scalarSize, usage: GPUBufferUsage.STORAGE });
        
        this.paramsBuffer = this.device.createBuffer({ label: 'Smoke_Params', size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        this.emitterBuffer = this.device.createBuffer({ label: 'Smoke_Emitters', size: 64 * 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });

        const createBG = (inGrid: GPUBuffer, outGrid: GPUBuffer, inPres: GPUBuffer, outPres: GPUBuffer) => this.device.createBindGroup({
            label: 'Smoke_BindGroup',
            layout: this.bgl,
            entries: [
                { binding: 0, resource: { buffer: inGrid } },
                { binding: 1, resource: { buffer: outGrid } },
                { binding: 2, resource: { buffer: this.paramsBuffer } },
                { binding: 3, resource: { buffer: this.emitterBuffer } },
                { binding: 4, resource: { buffer: this.divergenceBuffer } },
                { binding: 5, resource: { buffer: inPres } },
                { binding: 6, resource: { buffer: outPres } }
            ]
        });

        this.bindGroupA = createBG(this.gridA, this.gridB, this.pressureA, this.pressureB);
        this.bindGroupB = createBG(this.gridB, this.gridA, this.pressureB, this.pressureA);
        
        this.bindGroupJacobiA = createBG(this.gridA, this.gridB, this.pressureA, this.pressureB);
        this.bindGroupJacobiB = createBG(this.gridA, this.gridB, this.pressureB, this.pressureA);

        const entries = ['advect', 'applyForces', 'computeDivergence', 'pressureJacobi', 'subtractGradient', 'clearPressure'];
        const layout = this.device.createPipelineLayout({ bindGroupLayouts: [this.bgl] });
        
        for (const entry of entries) {
            this.pipelines[entry] = this.device.createComputePipeline({
                label: `Smoke_Pipe_${entry}`, layout, compute: { module, entryPoint: entry }
            });
        }
    }

    get bindGroup() { return this.bindGroupA; }

    step(viewProj: Float32Array) {
        const emitters = world.entities.filter(e => e.smokeGenerator && e.pos);
        const emitterData = new Float32Array(Math.max(1, emitters.length) * 8);
        emitters.forEach((ent, i) => {
            const off = i * 8; const s = ent.smokeGenerator!;
            emitterData[off] = ent.pos!.x;
            emitterData[off + 1] = ent.pos!.y;
            emitterData[off + 2] = s.radius; emitterData[off + 3] = s.density;
            emitterData[off + 4] = s.color.x; emitterData[off + 5] = s.color.y;
        });

        if (emitters.length > 0) this.device.queue.writeBuffer(this.emitterBuffer, 0, emitterData);

        const params = new Float32Array(32);
        params[0] = PHYSICS_CONFIG.DT; params[1] = 5.0; params[2] = 0.99; 
        new Uint32Array(params.buffer)[3] = emitters.length;
        params.set(viewProj, 4);
        params.set([-BOUNDS.width/2, -BOUNDS.height/2, BOUNDS.width/2, BOUNDS.height/2], 20);
        params[24] = performance.now() / 1000;
        this.device.queue.writeBuffer(this.paramsBuffer, 0, params);

        const enc = this.device.createCommandEncoder({ label: 'Smoke_Step' });
        const dispatch = (p: string, bg: GPUBindGroup) => {
            const pass = enc.beginComputePass();
            pass.setPipeline(this.pipelines[p]!); pass.setBindGroup(0, bg);
            pass.dispatchWorkgroups(GRID_RES / 8, GRID_RES / 8); pass.end();
        };

        dispatch('advect', this.bindGroupA);
        dispatch('applyForces', this.bindGroupB);
        dispatch('computeDivergence', this.bindGroupA);
        dispatch('clearPressure', this.bindGroupA);
        for(let i=0; i<30; i++) {
            dispatch('pressureJacobi', i % 2 === 0 ? this.bindGroupJacobiA : this.bindGroupJacobiB);
        }
        dispatch('subtractGradient', this.bindGroupA);
        enc.copyBufferToBuffer(this.gridB, 0, this.gridA, 0, GRID_RES * GRID_RES * 16);
        this.device.queue.submit([enc.finish()]);
    }
}
