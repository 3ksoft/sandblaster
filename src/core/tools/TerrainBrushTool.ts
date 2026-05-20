import { Tool } from './Tool';
import type { Vec2 } from '../types';
import type { Schema } from './Schema';
import { BOUNDS } from '../constants';

export class TerrainBrushTool extends Tool {
    isDragging = false;

    constructor(engine: any) {
        super(engine);
        this.options = {
            radius: 1.0,
            action: 'dig'
        };
    }

    override toolOptions(): Schema {
        return {
            radius: { label: 'Radius', type: 'number', min: 0.1, max: 5.0, step: 0.1, default: 1.0 },
            action: { label: 'Action', type: 'enum', options: ['dig', 'add_rock'], default: 'dig' }
        };
    }

    override onMouseDown(e: MouseEvent, pos: Vec2) {
        if (e.button !== 0) return;
        this.isDragging = true;
        this.applyBrush(pos);
    }

    override onMouseMove(e: MouseEvent, pos: Vec2) {
        if (this.isDragging) {
            this.applyBrush(pos);
        }
    }

    override onMouseUp() {
        this.isDragging = false;
    }

    private applyBrush(pos: Vec2) {
        const ctx = this.engine.terrainCtx;
        if (!ctx) return;

        const radius = this.options.radius;
        const width = this.engine.terrainCanvas.width;
        const height = this.engine.terrainCanvas.height;

        const cx = ((pos.x / (BOUNDS.width / 2)) + 1) * 0.5 * width;
        const cy = (1 - (pos.y / (BOUNDS.height / 2))) * 0.5 * height;
        const pxRadius = (radius / BOUNDS.width) * width;

        ctx.save();
        // Unmodifiable bedrock boundary frame (10px sides, 14px bottom).
        ctx.beginPath();
        ctx.rect(10, 0, width - 20, height - 14);
        ctx.clip();

        ctx.beginPath();
        ctx.arc(cx, cy, pxRadius, 0, Math.PI * 2);

        if (this.options.action === 'dig') {
            ctx.globalCompositeOperation = 'destination-out';
            ctx.fill();
        } else if (this.options.action === 'add_rock') {
            ctx.globalCompositeOperation = 'source-over';
            ctx.fillStyle = 'black';
            ctx.fill();
        }
        ctx.restore();

        this.engine.rebuildTerrainMesh();
    }

    override onUpdate() {
        this.clearRenderables();
        if (this.engine.mouse) {
            this.addRenderable({
                pos: { ...this.engine.mouse },
                collider: {
                    shape: 'circle',
                    pos: { x: 0, y: 0 },
                    rotation: 0,
                    scale: { x: 1, y: 1 },
                    radius: this.options.radius
                },
                tint: this.options.action === 'dig' ? "rgba(255, 80, 80, 0.25)" : "rgba(120, 90, 60, 0.3)"
            });
        }
    }
}
