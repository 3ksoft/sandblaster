import { unifiedShaderCode } from '@/physics/wgsl/unified_index';
import { UNIFIED_GRID_W, UNIFIED_GRID_H } from '@/physics/types';
import { SIZEOF_GridCell, SIZEOF_UnifiedSimulationParams, serializeUnifiedSimulationParams } from '@/physics/Codec_Unified';
import { defaultParamValues, buildSimParams, type ParamValues, type EngineState } from './SimParams';

const GRID_W = UNIFIED_GRID_W;
const GRID_H = UNIFIED_GRID_H;
const CELLS = GRID_W * GRID_H;
const GRID_BYTES = CELLS * SIZEOF_GridCell;
const WG_X = Math.ceil(GRID_W / 8);
const WG_Y = Math.ceil(GRID_H / 8);
const PRESSURE_ITERS = 50;

const WATER_PASSES = ['water_voxelize', 'water_advect', 'water_forces', 'water_divergence'] as const;

/**
 * Target unified engine: one shared Eulerian GridCell grid (water MAC + gas + thermo).
 * F1: water MAC solver on GridCell.water_*. All tunables flow from SimParams → uniform.
 */
export class UnifiedSim {
    device: GPUDevice;
    ready = false;

    gridA!: GPUBuffer;
    gridB!: GPUBuffer;
    paramsBuffer!: GPUBuffer;

    // Live tunable values (init from registry defaults) + engine-managed state.
    values: ParamValues = defaultParamValues();
    engine: EngineState = {
        dt: 1 / 60,
        substeps: 1,
        worldBounds: [-GRID_W / 2, -GRID_H / 2, GRID_W / 2, GRID_H / 2],
        brush: { x: 0, y: 0, radius: 0, active: 0 },
    };

    private bindGroupAB!: GPUBindGroup; // in=A, out=B
    private bindGroupBA!: GPUBindGroup; // in=B, out=A
    pipelines: Record<string, GPUComputePipeline> = {};

    constructor(device: GPUDevice) {
        this.device = device;
    }

    async init() {
        const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
        this.gridA = this.device.createBuffer({ label: 'Unified_GridA', size: GRID_BYTES, usage });
        this.gridB = this.device.createBuffer({ label: 'Unified_GridB', size: GRID_BYTES, usage });
        this.paramsBuffer = this.device.createBuffer({ label: 'Unified_Params', size: SIZEOF_UnifiedSimulationParams, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

        const mod = this.device.createShaderModule({ label: 'Unified_Module', code: unifiedShaderCode });
        const bgl = this.device.createBindGroupLayout({
            entries: [
                { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
            ],
        });
        const layout = this.device.createPipelineLayout({ bindGroupLayouts: [bgl] });
        const mkBind = (inB: GPUBuffer, outB: GPUBuffer) => this.device.createBindGroup({
            layout: bgl,
            entries: [
                { binding: 0, resource: { buffer: inB } },
                { binding: 1, resource: { buffer: outB } },
                { binding: 2, resource: { buffer: this.paramsBuffer } },
            ],
        });
        this.bindGroupAB = mkBind(this.gridA, this.gridB);
        this.bindGroupBA = mkBind(this.gridB, this.gridA);

        const mk = (entry: string) => { this.pipelines[entry] = this.device.createComputePipeline({ label: `Unified_${entry}`, layout, compute: { module: mod, entryPoint: entry } }); };
        mk('foundation_test');
        mk('water_voxelize'); mk('water_advect'); mk('water_forces'); mk('water_divergence'); mk('water_pressure'); mk('water_gradient');

        this.ready = true;
    }

    private writeParams() {
        const buf = new ArrayBuffer(SIZEOF_UnifiedSimulationParams);
        serializeUnifiedSimulationParams(buildSimParams(this.values, this.engine), new DataView(buf), 0);
        this.device.queue.writeBuffer(this.paramsBuffer, 0, buf);
    }

    // F0 foundation: gridA → gridB single dispatch.
    runFoundationTest() {
        const enc = this.device.createCommandEncoder({ label: 'Unified_Foundation' });
        const pass = enc.beginComputePass();
        pass.setPipeline(this.pipelines['foundation_test']!);
        pass.setBindGroup(0, this.bindGroupAB);
        pass.dispatchWorkgroups(Math.ceil(CELLS / 64));
        pass.end();
        this.device.queue.submit([enc.finish()]);
    }

    // Water MAC step. gridA holds the authoritative state before and after.
    step() {
        if (!this.ready) return;
        this.writeParams();
        const enc = this.device.createCommandEncoder({ label: 'Unified_Step' });

        const pass2d = (entry: string) => {
            const p = enc.beginComputePass();
            p.setPipeline(this.pipelines[entry]!);
            p.setBindGroup(0, this.bindGroupAB);
            p.dispatchWorkgroups(WG_X, WG_Y);
            p.end();
            enc.copyBufferToBuffer(this.gridB, 0, this.gridA, 0, GRID_BYTES);
        };

        for (const e of WATER_PASSES) pass2d(e);

        // Jacobi pressure: in-place ping-pong, no copy between iterations.
        let readA = true;
        for (let i = 0; i < PRESSURE_ITERS; i++) {
            const p = enc.beginComputePass();
            p.setPipeline(this.pipelines['water_pressure']!);
            p.setBindGroup(0, readA ? this.bindGroupAB : this.bindGroupBA);
            p.dispatchWorkgroups(WG_X, WG_Y);
            p.end();
            readA = !readA;
        }
        if (!readA) enc.copyBufferToBuffer(this.gridB, 0, this.gridA, 0, GRID_BYTES);

        pass2d('water_gradient');

        this.device.queue.submit([enc.finish()]);
    }
}
