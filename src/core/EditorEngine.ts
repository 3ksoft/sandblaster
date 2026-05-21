import { AppEngine } from './AppEngine';
import { getMouseWorld } from './utils';
import { BOUNDS } from './constants';
import { world, type Entity } from './ecs';
import { createWorldBounds } from './EntityFactory';
import type { ToolMode, PlacementState } from './tools/types';
import { markRaw } from 'vue';
import { generateTerrainSDF } from '../mesh/SDF';
import { importMeshFromImageData } from './Import';

import { Tool } from './tools/Tool';
import { ManipulateTool } from './tools/ManipulateTool';
import { TerrainBrushTool } from './tools/TerrainBrushTool';
import { WaterBrushTool } from './tools/WaterBrushTool';
import { GasBrushTool } from './tools/GasBrushTool';
import type { Vec2 } from './types';
import { defaultParamValues } from './SimParams';

export class EditorEngine extends AppEngine {
    private _tool: ToolMode = 'manipulate';
    placement: PlacementState = null;
    draggedEntity: Entity | null = null;
    dragOffset = { x: 0, y: 0 };

    isPanning = false;
    lastMouseWorld: Vec2 = { x: 0, y: 0 };
    mouseWorld: Vec2 = { x: 0, y: 0 };
    
    onSelectionChanged?: (ents: Entity[]) => void;
    onRopeStateChange?: () => void;
    onToolChange?: (tool: ToolMode) => void;

    private mouseHandlers: { name: string, fn: any }[] = [];

    tools: Partial<Record<ToolMode, Tool>> = {};

    // Terrain density mask canvas
    terrainCanvas!: OffscreenCanvas;
    terrainCtx!: OffscreenCanvasRenderingContext2D;
    terrainEntity: Entity | null = null;
    private isRemeshing = false;
    private needsRebuild = false;

    get mouse(): Vec2 { return this.mouseWorld; }
    get tool(): ToolMode { return this._tool; }
    set tool(t: ToolMode) {
        if (this._tool === t) return;
        this.tools[this._tool]?.deactivate();
        this._tool = t;
        this.tools[this._tool]?.activate();
        this.onToolChange?.(t);
    }

    constructor(container: HTMLElement) {
        super(container);
        this.tools['manipulate'] = new ManipulateTool(this);
        this.tools['terrain_brush'] = new TerrainBrushTool(this);
        this.tools['water_brush'] = new WaterBrushTool(this);
        this.tools['gas_brush'] = new GasBrushTool(this);
    }

    override async init() {
        await super.init();
        
        // Setup Offscreen Canvas for procedural mine terrain with resolution set by SimParams
        const defaults = defaultParamValues();
        const [w, h] = (defaults.terrainResolution as string).split('x').map(Number);
        this.terrainCanvas = new OffscreenCanvas(w ?? 512, h ?? 1024);
        this.terrainCtx = this.terrainCanvas.getContext('2d', { willReadFrequently: true })!;

        this.generateProceduralMine();

        const hasBounds = world.entities.some(e => e.id === 'world_bounds');
        if (!hasBounds) {
            createWorldBounds();
        }

        // Zawsze budujemy SDF i overlay przy starcie, aby zapewnić fizykę krawędzi i renderowanie
        await this.rebuildTerrainMesh();
        
        const add = (name: string, fn: any, opts?: any) => {
            const handler = fn.bind(this);
            window.addEventListener(name, handler, opts);
            this.mouseHandlers.push({ name, fn: handler });
        };

        add('mousedown', this.onMouseDown);
        add('mousemove', this.onMouseMove);
        add('mouseup', () => {
            this.draggedEntity = null;
            this.isPanning = false;
            this.onMouseUp();
        });
        add('wheel', this.onWheel, { passive: false });
        add('contextmenu', this.onContextMenu);

        add('keydown', (e: KeyboardEvent) => {
            if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
            if (e.key === 'Escape') {
                this.draggedEntity = null;
                this.isPanning = false;
            }
            if (e.key === '1' || e.key === '2') this.tool = 'manipulate';
            if (e.key === ' ') { e.preventDefault(); this.isPaused = !this.isPaused; }
            if (e.key === '.') { this.isPaused = true; this.stepPending = true; }
            if (e.key === 'v' || e.key === 'V') { this.renderer.showVelocities = !this.renderer.showVelocities; }
            this.onKeyDown(e);
        });
        add('keyup', this.onKeyUp);
    }

    generateProceduralMine() {
        const width = this.terrainCanvas.width;
        const height = this.terrainCanvas.height;
        const ctx = this.terrainCtx;

        ctx.clearRect(0, 0, width, height);
        ctx.fillStyle = 'black';
        
        // Prosty prostokąt jako baseline z 10-pikselowym marginesem,
        // by d3-contour poprawnie zamknęło ścieżki i wygenerowało siatkę.
        ctx.fillRect(10, 332, width - 20, height - 342);
    }

    changeTerrainResolution(newWidth: number, newHeight: number) {
        if (this.terrainCanvas.width === newWidth && this.terrainCanvas.height === newHeight) return;
        console.log(`[Terrain] Resizing canvas from ${this.terrainCanvas.width}x${this.terrainCanvas.height} to ${newWidth}x${newHeight}`);
        const temp = new OffscreenCanvas(this.terrainCanvas.width, this.terrainCanvas.height);
        const tempCtx = temp.getContext('2d', { willReadFrequently: true })!;
        tempCtx.drawImage(this.terrainCanvas, 0, 0);
        this.terrainCanvas.width = newWidth;
        this.terrainCanvas.height = newHeight;
        this.terrainCtx.clearRect(0, 0, newWidth, newHeight);
        this.terrainCtx.drawImage(temp, 0, 0, temp.width, temp.height, 0, 0, newWidth, newHeight);
        this.rebuildTerrainMesh();
    }

    async rebuildTerrainMesh() {
        // Push the latest mask to the renderer overlay every call — cheap GPU upload,
        // and we want live preview even when the heavy mesh rebuild is debounced below.
        this.renderer?.updateTerrainOverlay(this.terrainCanvas);

        if (this.isRemeshing) {
            this.needsRebuild = true;
            return;
        }
        this.isRemeshing = true;
        this.physics.stateVersion++;
        const t0 = performance.now();

        try {
            const imgData = this.terrainCtx.getImageData(0, 0, this.terrainCanvas.width, this.terrainCanvas.height);
            const t1 = performance.now();
            
            const sdfData = generateTerrainSDF(imgData, 256, 512);
            const t2 = performance.now();
            
            this.physics.setTerrainSDF(sdfData);
            const t3 = performance.now();
            
            if (this.terrainEntity) {
                this.physics.releaseParticles(this.terrainEntity.mesh!.particleIndices);
                this.physics.releaseConstraints(this.terrainEntity.mesh!.constraintIndices);
                this.renderer.releaseMesh(this.terrainEntity.mesh!);
                world.remove(this.terrainEntity);
                this.terrainEntity = null;
            }

            const ent = await importMeshFromImageData(this, imgData, 'terrain', {x: 0, y: 0}, 0, 10.0, 'wood');
            if (ent && ent.mesh) {
                this.terrainEntity = ent;
                
                // Kotwiczymy krawędzie terenu kopalni tak by nie runęły w dół
                for (const pIdx of ent.mesh.particleIndices) {
                    const p = this.physics.getParticle(pIdx);
                    // Rozszerzony margines łapania punktów brzegowych (-24/+24 zamiast -25/+25),
                    // ponieważ 10-pikselowy margines canvasu sprawia, że punkty nie dotykają równo wartości 25.0
                    if (p.pos[0] < -24.0 || p.pos[0] > 24.0 || p.pos[1] < -48.0 || p.pos[1] > 48.0) {
                        // offset 16 to pole mass we Float32Array (0.0 robi obiekt statycznym)
                        this.physics.state.particlesView.setFloat32(pIdx * 32 + 16, 0.0, true);
                    }
                }
            }

            console.log(`[Performance] Terrain SDF: ${(t3 - t0).toFixed(1)}ms total | GetImage: ${(t1 - t0).toFixed(1)}ms | JFA: ${(t2 - t1).toFixed(1)}ms | Upload: ${(t3 - t2).toFixed(1)}ms`);
        } finally {
            this.isRemeshing = false;
            if (this.needsRebuild) {
                this.needsRebuild = false;
                setTimeout(() => this.rebuildTerrainMesh(), 0);
            }
        }
    }

    override dispose() {
        for (const h of this.mouseHandlers) window.removeEventListener(h.name, h.fn);
        this.tools[this._tool]?.deactivate();
        super.dispose();
    }

    private onMouseDown(e: MouseEvent) {
        if (e.target !== this.canvas) return;
        const pos = getMouseWorld(e, this.canvas, BOUNDS, this.renderer.cameraPos, this.renderer.cameraZoom);
        
        if (e.button === 1) {
            e.preventDefault();
            this.isPanning = true;
            this.lastMouseWorld = { ...pos };
            return;
        }

        this.tools[this._tool]?.onMouseDown(e, pos);
    }

    private onMouseUp() {
        this.tools[this._tool]?.onMouseUp();
    }

    private onKeyDown(e: KeyboardEvent) {
        this.tools[this._tool]?.onKeyDown(e);
    }

    private onKeyUp(e: KeyboardEvent) {
        this.tools[this._tool]?.onKeyUp(e);
    }

    private onMouseMove(e: MouseEvent) {
        const pos = getMouseWorld(e, this.canvas, BOUNDS, this.renderer.cameraPos, this.renderer.cameraZoom);
        this.mouseWorld = pos;

        if (this.isPanning) {
            const dx = pos.x - this.lastMouseWorld.x;
            const dy = pos.y - this.lastMouseWorld.y;
            
            const newCamPos = new Float32Array([
                this.renderer.cameraPos[0] - dx,
                this.renderer.cameraPos[1] - dy
            ]);
            
            this.renderer.updateCamera(newCamPos, this.renderer.cameraZoom);
            const updatedPos = getMouseWorld(e, this.canvas, BOUNDS, this.renderer.cameraPos, this.renderer.cameraZoom);
            this.lastMouseWorld = { ...updatedPos };
            return;
        }
        
        this.tools[this._tool]?.onMouseMove(e, pos);
    }

    private onWheel(e: WheelEvent) {
        this.tools[this._tool]?.onWheel(e);
        if (e.defaultPrevented) return;

        if (e.target === this.canvas) {
            e.preventDefault();

            const rect = this.canvas.getBoundingClientRect();
            const screenX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
            const screenY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
            
            const mouseBefore = this.mouseWorld;
            const zoomSpeed = 0.15;
            const delta = e.deltaY > 0 ? 1 - zoomSpeed : 1 + zoomSpeed;
            const nextZoom = Math.max(0.05, Math.min(20, this.renderer.cameraZoom * delta));

            const canvasAspect = rect.width / rect.height;
            const targetHeight = 14;
            const h = (targetHeight / 2) / nextZoom;
            const w = h * canvasAspect;

            const newCamPos = new Float32Array([
                mouseBefore.x - screenX * w,
                mouseBefore.y - screenY * h
            ]);
            
            this.renderer.updateCamera(newCamPos, nextZoom);
        }
    }

    private onContextMenu(e: MouseEvent) {
        if (e.target !== this.canvas) return;
        this.tools[this._tool]?.onContextMenu(e);
    }

    override onUpdate() {
        super.onUpdate();
        const activeTool = this.tools[this._tool];
        if (activeTool) {
            activeTool.onUpdate();
            for (const r of activeTool.renderables) {
                this.renderer.addRenderable(r);
            }
        }
    }

    override clearScene() {
        super.clearScene();
        this.lastObstacleCount = -1;
        this.onSelectionChanged?.([]);
    }
}
