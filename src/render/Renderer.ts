import { mat4 } from 'wgpu-matrix';
import { Physics, MAX_PARTICLES, MAX_OBSTACLES, MAX_CONSTRAINTS, MPM_MAX_PARTICLES } from '../physics/Physics';
import { BOUNDS } from '../core/constants';
import { world } from '../core/ecs';
import type { Renderable, Mesh } from '../core/types';
import Color from 'color';

export class Renderer {
    device: GPUDevice; context: GPUCanvasContext; format: GPUTextureFormat;
    renderPipeline!: GPURenderPipeline; linePipeline!: GPURenderPipeline; gizmoPipeline!: GPURenderPipeline; meshPipeline!: GPURenderPipeline; smokePipeline!: GPURenderPipeline; texturedPipeline!: GPURenderPipeline; velPipeline!: GPURenderPipeline;
    showVelocities = false;
    bindGroup!: GPUBindGroup; meshBgl: GPUBindGroupLayout; smokeBgl: GPUBindGroupLayout; sampler: GPUSampler;
    meshBindGroups = new Map<string, GPUBindGroup | null>();
    private meshResources = new WeakMap<object, { gpu: GPUBuffer, idx: GPUBuffer }>();
    cameraPos = new Float32Array([0, 0]); cameraZoom = 1.0; vpBuffer: GPUBuffer; lastVP = new Float32Array(16).fill(0);
    gizmoBuffer: GPUBuffer; gizmoData = new Float32Array(256 * 12); gizmoCount = 0; renderables: Renderable[] = [];
    physics!: Physics;

    constructor(device: GPUDevice, canvas: HTMLCanvasElement) {
        this.device = device; this.context = canvas.getContext('webgpu')!; this.format = navigator.gpu.getPreferredCanvasFormat();
        this.context.configure({ device, format: this.format, alphaMode: 'premultiplied' });
        this.gizmoBuffer = device.createBuffer({ label: 'Renderer_Gizmo', size: 256 * 48, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
        this.vpBuffer = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
        this.meshBgl = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} }, { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} }] });
        this.smokeBgl = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } }, { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } }, { binding: 2, visibility: GPUShaderStage.COMPUTE | GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }, { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } }, { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } }, { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } }, { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } }] });
    }

    async init(physics: Physics) {
        this.physics = physics; const shaderCode = await (await fetch(new URL('../render/render.wgsl', import.meta.url))).text();
        const mod = this.device.createShaderModule({ code: shaderCode });
        const bgl = this.device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } }, { binding: 1, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } }, { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } }, { binding: 3, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } }, { binding: 4, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } }, { binding: 5, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } }] });
        this.bindGroup = this.device.createBindGroup({ layout: bgl, entries: [{ binding: 0, resource: { buffer: physics.particleBuffer } }, { binding: 1, resource: { buffer: physics.obstacleBuffer } }, { binding: 2, resource: { buffer: this.vpBuffer } }, { binding: 3, resource: { buffer: physics.constraintBuffer } }, { binding: 4, resource: { buffer: this.gizmoBuffer } }, { binding: 5, resource: { buffer: physics.physicsDataBuffer, offset: 458752, size: MPM_MAX_PARTICLES * 88 } }] });
        const layout = this.device.createPipelineLayout({ bindGroupLayouts: [bgl] });
        const meshLayout = this.device.createPipelineLayout({ bindGroupLayouts: [bgl, this.meshBgl] });
        const targets: any = [{ format: this.format, blend: { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } } }];
        this.renderPipeline = this.device.createRenderPipeline({ layout, vertex: { module: mod, entryPoint: 'vs' }, fragment: { module: mod, entryPoint: 'fs', targets }, primitive: { topology: 'triangle-list' } });
        this.linePipeline = this.device.createRenderPipeline({ layout, vertex: { module: mod, entryPoint: 'vs_lines' }, fragment: { module: mod, entryPoint: 'fs_lines', targets }, primitive: { topology: 'line-list' } });
        this.gizmoPipeline = this.device.createRenderPipeline({ layout, vertex: { module: mod, entryPoint: 'vs_gizmo' }, fragment: { module: mod, entryPoint: 'fs', targets }, primitive: { topology: 'triangle-list' } });
        this.meshPipeline = this.device.createRenderPipeline({ layout: meshLayout, vertex: { module: mod, entryPoint: 'vs_mesh', buffers: [{ arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'uint32' }, { shaderLocation: 1, offset: 4, format: 'float32x2' }] }] }, fragment: { module: mod, entryPoint: 'fs_mesh', targets }, primitive: { topology: 'triangle-list' } });
        this.texturedPipeline = this.device.createRenderPipeline({ layout: meshLayout, vertex: { module: mod, entryPoint: 'vs_textured' }, fragment: { module: mod, entryPoint: 'fs_textured', targets }, primitive: { topology: 'triangle-list' } });
        this.velPipeline = this.device.createRenderPipeline({ layout, vertex: { module: mod, entryPoint: 'vs_vel' }, fragment: { module: mod, entryPoint: 'fs_vel', targets }, primitive: { topology: 'line-list' } });
        const sMod = this.device.createShaderModule({ code: await (await fetch(new URL('../render/smoke.wgsl', import.meta.url))).text() });
        this.smokePipeline = this.device.createRenderPipeline({ layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.smokeBgl] }), vertex: { module: sMod, entryPoint: 'vs_smoke' }, fragment: { module: sMod, entryPoint: 'fs_smoke', targets }, primitive: { topology: 'triangle-list' } });
        this.updateCamera(this.cameraPos, this.cameraZoom);
    }

    updateCamera(pos: Float32Array, zoom: number) {
        this.cameraPos.set(pos); this.cameraZoom = zoom; const w = (BOUNDS.width/2)/zoom; const h = (BOUNDS.height/2)/zoom;
        const vp = mat4.ortho(pos[0]-w, pos[0]+w, pos[1]-h, pos[1]+h, -1, 1); this.lastVP.set(vp as any);
        this.device.queue.writeBuffer(this.vpBuffer, 0, vp.buffer);
    }

    addRenderable(r: Renderable) { this.renderables.push(r); }

    releaseMesh(m: object) {
        const res = this.meshResources.get(m);
        if (!res) return;
        res.gpu.destroy();
        res.idx.destroy();
        this.meshResources.delete(m);
    }

    private parseColor(c: string | undefined) { const res = Color(c || "white").rgb(); return new Float32Array([res.red()/255, res.green()/255, res.blue()/255, res.alpha()]); }
    private pushGizmo(x: number, y: number, sx: number, sy: number, col: string, rot: number, type: number) {
        if (this.gizmoCount >= 256) return; const off = this.gizmoCount * 12; this.gizmoData[off]=x; this.gizmoData[off+1]=y; this.gizmoData[off+2]=sx; this.gizmoData[off+3]=sy;
        this.gizmoData.set(this.parseColor(col), off+4); this.gizmoData[off+8]=rot; new Uint32Array(this.gizmoData.buffer)[off+9]=type; this.gizmoCount++;
    }

    getMeshBindGroup(url: string): GPUBindGroup | null {
        if (this.meshBindGroups.has(url)) return this.meshBindGroups.get(url)!;
        this.meshBindGroups.set(url, null); const img = new Image(); img.src = url;
        img.onload = async () => { try { await img.decode(); const b = await createImageBitmap(img); const t = this.device.createTexture({ size: [b.width, b.height, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT }); this.device.queue.copyExternalImageToTexture({ source: b }, { texture: t }, [b.width, b.height]); const bg = this.device.createBindGroup({ layout: this.meshBgl, entries: [{ binding: 0, resource: t.createView() }, { binding: 1, resource: this.sampler }] }); this.meshBindGroups.set(url, bg); b.close(); } catch(e) { this.meshBindGroups.delete(url); } };
        return null;
    }

    render() {
        for (const r of this.renderables) {
            if (r.frame) this.pushGizmo(r.frame.x, r.frame.y, r.frame.w/2, r.frame.h/2, r.tint||"white", r.rotation||0, 0);
            else if (r.collider && r.pos) {
                const c = r.collider; const col = r.tint || "rgba(255,255,255,0.5)";
                if (c.shape === 'circle') this.pushGizmo(r.pos.x, r.pos.y, c.radius, c.radius, col, 0, 1);
                else this.pushGizmo(r.pos.x, r.pos.y, c.halfSize.x, c.halfSize.y, col, r.rotation||0, 0);
            }
        }
        if (this.gizmoCount > 0) this.device.queue.writeBuffer(this.gizmoBuffer, 0, this.gizmoData.buffer, 0, this.gizmoCount * 48);
        const enc = this.device.createCommandEncoder(); const view = this.context.getCurrentTexture().createView();
        const pass = enc.beginRenderPass({ colorAttachments: [{ view, clearValue: { r: 1, g: 1, b: 1, a: 1 }, loadOp: 'clear', storeOp: 'store' }] });
        pass.setBindGroup(0, this.bindGroup);
        if ((window as any).engine?.smoke?.bindGroup) { pass.setPipeline(this.smokePipeline); pass.setBindGroup(0, (window as any).engine.smoke.bindGroup); pass.draw(6, 1, 0, 0); pass.setBindGroup(0, this.bindGroup); }
        
        const texturedRenderables = this.renderables.filter(r => r.textureUrl && r.pos);
        for (const r of texturedRenderables) {
            const bg = this.getMeshBindGroup(r.textureUrl!); if (bg) {
                this.pushGizmo(r.pos!.x, r.pos!.y, r.scale?.x || 1, r.scale?.y || 1, r.tint || "rgba(255,255,255,0.5)", r.rotation || 0, 99);
                this.device.queue.writeBuffer(this.gizmoBuffer, (this.gizmoCount-1)*48, this.gizmoData.buffer, (this.gizmoCount-1)*48, 48);
                pass.setPipeline(this.texturedPipeline); pass.setBindGroup(1, bg); pass.draw(6, 1, 0, this.gizmoCount - 1);
            }
        }

        pass.setPipeline(this.renderPipeline); pass.draw(6, MAX_OBSTACLES, 0, 0); pass.draw(6, MAX_PARTICLES, 0, 1024);
        if (this.physics.numMpmParticles > 0) pass.draw(6, this.physics.numMpmParticles, 0, 1024 + 8192);

        // Mesh textures first, then constraint lines on top so the trimesh
        // wireframe is visible against the texture.
        for (const ent of world.with('mesh')) {
            const m = ent.mesh!; if (!m.vertices || m.vertices.length === 0) continue;
            let res = this.meshResources.get(m); if (!res) {
                const vd = new ArrayBuffer(m.particleIndices.length * 12); const vi = new Uint32Array(vd); const vv = new Float32Array(vd);
                for(let i=0; i<m.particleIndices.length; i++) { vi[i*3]=m.particleIndices[i]!; vv[i*3+1]=m.uvs[i*2]!; vv[i*3+2]=m.uvs[i*2+1]!; }
                const gpu = this.device.createBuffer({ size: vd.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST, mappedAtCreation: true }); new Uint8Array(gpu.getMappedRange()).set(new Uint8Array(vd)); gpu.unmap();
                const it = new Uint16Array(m.indices); const al = (it.byteLength + 3) & ~3; const idx = this.device.createBuffer({ size: al, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST, mappedAtCreation: true }); new Uint16Array(idx.getMappedRange()).set(it); idx.unmap();
                res = { gpu, idx }; this.meshResources.set(m, res);
            }
            const bg = m.textureUrl ? this.getMeshBindGroup(m.textureUrl) : null;
            if (res.gpu && res.idx && bg) { pass.setPipeline(this.meshPipeline); pass.setBindGroup(0, this.bindGroup); pass.setBindGroup(1, bg); pass.setVertexBuffer(0, res.gpu); pass.setIndexBuffer(res.idx, 'uint16'); pass.drawIndexed(m.indices.length); }
        }

        pass.setPipeline(this.linePipeline); pass.draw(2, MAX_CONSTRAINTS, 0, 0);
        if (this.showVelocities) { pass.setPipeline(this.velPipeline); pass.draw(2, MAX_PARTICLES, 0, 0); }

        if (this.gizmoCount > 0) { pass.setPipeline(this.gizmoPipeline); pass.draw(6, this.gizmoCount, 0, 0); this.gizmoCount = 0; }
        pass.end(); this.device.queue.submit([enc.finish()]); this.renderables = [];
    }
}
