import { Tool } from './Tool';
import type { Vec2 } from '../types';
import type { Schema } from './Schema';

export class WaterBrushTool extends Tool {
    isDragging = false;

    constructor(engine: any) {
        super(engine);
        this.options = { radius: 1.0 };
    }

    override toolOptions(): Schema {
        return {
            radius: { label: 'Radius', type: 'number', min: 0.1, max: 5.0, step: 0.1, default: 1.0 }
        };
    }

    override onMouseDown(e: MouseEvent, pos: Vec2) {
        if (e.button !== 0) return;
        this.isDragging = true;
        this.applyBrush(pos);
    }

    override onMouseMove(e: MouseEvent, pos: Vec2) {
        if (this.isDragging) this.applyBrush(pos);
    }

    override onMouseUp() {
        this.isDragging = false;
        const sim = (this.engine as any).water;
        if (sim) sim.setBrush(0, 0, 0, 0);
    }

    override deactivate() {
        super.deactivate();
        const sim = (this.engine as any).water;
        if (sim) sim.setBrush(0, 0, 0, 0);
    }

    private applyBrush(pos: Vec2) {
        const sim = (this.engine as any).water;
        if (!sim) return;
        sim.setBrush(pos.x, pos.y, this.options.radius, 1);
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
                tint: "rgba(60, 140, 220, 0.3)"
            });
        }
    }
}
