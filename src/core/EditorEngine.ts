import { AppEngine } from './AppEngine';
import { getMouseWorld } from './utils';
import { BOUNDS } from './constants';
import { world, type Entity } from './ecs';
import { createWorldBounds } from './EntityFactory';
import type { ToolMode, PlacementState } from './tools/types';
import { extractMeshFromImageData } from '../mesh/BrowserMeshExtractor';
import { markRaw } from 'vue';

import { Tool } from './tools/Tool';
import { ManipulateTool } from './tools/ManipulateTool';
import { TerrainBrushTool } from './tools/TerrainBrushTool';
import { WaterBrushTool } from './tools/WaterBrushTool';
import { GasBrushTool } from './tools/GasBrushTool';
import type { Vec2 } from './types';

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
        
        // Setup Offscreen Canvas for procedural mine terrain with high resolution
        this.terrainCanvas = new OffscreenCanvas(512, 2048);
        this.terrainCtx = this.terrainCanvas.getContext('2d', { willReadFrequently: true })!;

        // Draw default flat mine ground (top part is sky, bottom part is deep solid rock)
        this.terrainCtx.fillStyle = 'black';
        this.terrainCtx.fillRect(0, 332, 512, 1716);

        const hasBounds = world.entities.some(e => e.id === 'world_bounds');
        if (!hasBounds) {
            createWorldBounds();
        }

        const hasTerrain = world.entities.some(e => e.id === 'mine_terrain_mesh');
        if (!hasTerrain) {
            await this.rebuildTerrainMesh();
        }
        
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
            const data = extractMeshFromImageData(imgData);
            const t2 = performance.now();
            if (!data || !data.points || data.points.length === 0) {
                if (this.terrainEntity) {
                    world.remove(this.terrainEntity);
                    this.terrainEntity = null;
                }
                return;
            }

            const rawPoints = data.points;
            const triangles = data.triangles;
            const width = data.width || 128;
            const height = data.height || 74;
            const pCount = rawPoints.length / 2;

            // Release old terrain particle/constraint allocations from GPU physics solver
            if (this.terrainEntity) {
                this.physics.releaseParticles(this.terrainEntity.mesh!.particleIndices);
                this.physics.releaseConstraints(this.terrainEntity.mesh!.constraintIndices);
                this.renderer.releaseMesh(this.terrainEntity.mesh!);
            }

            const pIndices = this.physics.allocateParticles(pCount);
            const preset = { compliance: 1e-6, mass: 0.5, friction: 0.6, radius: 0.05, appearance: 3 }; // Soil (Wood) Preset
            const uvs = new Float32Array(rawPoints.length);

            const mapToWorld = (cx: number, cy: number) => {
                const wx = ((cx / width) * 2 - 1) * (BOUNDS.width / 2);
                const wy = -((cy / height) * 2 - 1) * (BOUNDS.height / 2);
                return { x: wx, y: wy };
            };

            for (let i = 0; i < pCount; i++) {
                const px_raw = rawPoints[i * 2]!;
                const py_raw = rawPoints[i * 2 + 1]!;
                uvs[i * 2] = px_raw / width;
                uvs[i * 2 + 1] = py_raw / height;
                const wPos = mapToWorld(px_raw, py_raw);

                const pIdx = pIndices[i];
                if (pIdx === undefined) continue;

                // Anchor particles that lie inside the unmodifiable bedrock boundary frame
                const isBoundary = px_raw < 10.5 || 
                                   px_raw > width - 10.5 || 
                                   py_raw > height - 14.5;
                const mass = isBoundary ? 0.0 : preset.mass;
                const appearance = isBoundary ? 1 : preset.appearance;

                this.physics.setParticle(
                    pIdx,
                    new Float32Array([wPos.x, wPos.y]),
                    new Float32Array([wPos.x, wPos.y]),
                    mass,
                    preset.friction,
                    preset.radius,
                    appearance,
                    0
                );
            }

            const triEdgeCount = new Map<string, number>();
            for (let i = 0; i < triangles.length; i += 3) {
                for (const [ra, rb] of [
                    [triangles[i]!, triangles[i + 1]!],
                    [triangles[i + 1]!, triangles[i + 2]!],
                    [triangles[i + 2]!, triangles[i]!]
                ] as [number, number][]) {
                    const k = `${Math.min(ra, rb)}_${Math.max(ra, rb)}`;
                    triEdgeCount.set(k, (triEdgeCount.get(k) ?? 0) + 1);
                }
            }

            const edges = new Set<string>();
            const cIndices: number[] = [];

            const addConstraint = (idxA: number, idxB: number) => {
                const a = pIndices[idxA];
                const b = pIndices[idxB];
                if (a === undefined || b === undefined) return;
                const key = `${Math.min(a, b)}_${Math.max(a, b)}`;
                if (edges.has(key)) return;
                edges.add(key);

                const [cIdx] = this.physics.allocateConstraints(1);
                if (cIdx === undefined) return;

                const pA = this.physics.getParticle(a);
                const pB = this.physics.getParticle(b);
                const dist = Math.hypot(pA.pos[0]! - pB.pos[0]!, pA.pos[1]! - pB.pos[1]!);
                const color = this.physics.assignColor(a, b);
                const rawKey = `${Math.min(idxA, idxB)}_${Math.max(idxA, idxB)}`;
                const cType = triEdgeCount.get(rawKey) === 1 ? 0x100 : 0;

                this.physics.setConstraint(cIdx, a, b, -1, color, cType, dist, preset.compliance, new Float32Array([0, 0]), 0.15);
                cIndices.push(cIdx);
            };

            for (let i = 0; i < triangles.length; i += 3) {
                addConstraint(triangles[i]!, triangles[i + 1]!);
                addConstraint(triangles[i + 1]!, triangles[i + 2]!);
                addConstraint(triangles[i + 2]!, triangles[i]!);
            }

            if (this.terrainEntity) {
                const m = this.terrainEntity.mesh!;
                m.vertices = Array.from(rawPoints);
                m.indices = Array.from(triangles);
                m.uvs = Array.from(uvs);
                m.particleIndices = pIndices;
                m.constraintIndices = cIndices;
                if (!m.textureUrl) {
                    m.textureUrl = '/api/assets/image?name=retro_tech_wood';
                }
            } else {
                this.terrainEntity = world.add(markRaw({
                    id: 'mine_terrain_mesh',
                    name: 'Mine Terrain',
                    pos: { x: 0, y: 0 },
                    rotation: 0,
                    scale: { x: 1, y: 1 },
                    mesh: {
                        vertices: Array.from(rawPoints),
                        indices: Array.from(triangles),
                        uvs: Array.from(uvs),
                        textureUrl: '/api/assets/image?name=retro_tech_wood',
                        particleIndices: pIndices,
                        constraintIndices: cIndices
                    },
                    editor_ui: { visible: true }
                }));
            }
            const t3 = performance.now();
            console.log(`[Performance] Rebuild Terrain: ${(t3 - t0).toFixed(1)}ms total | GetImage: ${(t1 - t0).toFixed(1)}ms | ExtractMesh: ${(t2 - t1).toFixed(1)}ms | PhysicsSync: ${(t3 - t2).toFixed(1)}ms`);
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
