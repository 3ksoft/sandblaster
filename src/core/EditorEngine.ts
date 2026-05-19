import { AppEngine } from './AppEngine';
import { getMouseWorld } from './utils';
import { BOUNDS } from './constants';
import { world, type Entity } from './ecs';
import { createWorldBounds } from './EntityFactory';
import { importMeshFromImageData } from './Import';
import { rectBitmap } from '../test/bitmap';
import type { ToolMode, PlacementState } from './tools/types';

import { Tool } from './tools/Tool';
import { ManipulateTool } from './tools/ManipulateTool';
import { RopeTool } from './tools/RopeTool';
import { JointTool } from './tools/JointTool';
import { ImportTool } from './tools/ImportTool';
import { FluidTool } from './tools/FluidTool';
import { SmokeTool } from './tools/SmokeTool';
import { ParticleTool } from './tools/ParticleTool';
import { ObstacleTool } from './tools/ObstacleTool';
import { TerrainBrushTool } from './tools/TerrainBrushTool';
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

    private mouseHandlers: { name: string, fn: any }[] = [];

    tools: Partial<Record<ToolMode, Tool>> = {};

    get mouse(): Vec2 { return this.mouseWorld; }
    get tool(): ToolMode { return this._tool; }
    set tool(t: ToolMode) {
        if (this._tool === t) return;
        this.tools[this._tool]?.deactivate();
        this._tool = t;
        this.tools[this._tool]?.activate();
    }

    constructor(container: HTMLElement) {
        super(container);
        this.tools['manipulate'] = new ManipulateTool(this);
        this.tools['particle'] = new ParticleTool(this);
        this.tools['obstacle'] = new ObstacleTool(this);
        this.tools['rope'] = new RopeTool(this);
        this.tools['joint'] = new JointTool(this);
        this.tools['import'] = new ImportTool(this);
        this.tools['fluid'] = new FluidTool(this);
        this.tools['smoke'] = new SmokeTool(this);
        this.tools['terrain_brush'] = new TerrainBrushTool(this);
    }

    override async init() {
        await super.init();
        if (world.entities.length === 0) {
            createWorldBounds();
            // Spawn default soil/ground block for the mine sandbox
            const rect = rectBitmap(120, 35);
            await importMeshFromImageData(
                this,
                rect,
                'coal_vein',
                { x: 0, y: -3.5 },
                0,
                1.5,
                'wood'
            );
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
            if (e.key === '0') this.tool = 'import';
            if (e.key === ' ') { e.preventDefault(); this.isPaused = !this.isPaused; }
            if (e.key === '.') { this.isPaused = true; this.stepPending = true; }
            if (e.key === 'v' || e.key === 'V') { this.renderer.showVelocities = !this.renderer.showVelocities; }
            this.onKeyDown(e);
        });
        add('keyup', this.onKeyUp);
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

            const newCamPos = new Float32Array([
                mouseBefore.x - (screenX * (BOUNDS.width / 2)) / nextZoom,
                mouseBefore.y - (screenY * (BOUNDS.height / 2)) / nextZoom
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
