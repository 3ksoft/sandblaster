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
    }

    private applyBrush(pos: Vec2) {
        const physics = this.engine.physics;
        if (!physics) return;
        // Spawn a blob of MPM (APIC) water particles at the brush. dx≈0.55 in the enlarged
        // domain → spacing ~dx/2 gives ~4 particles per grid cell. Water material: type_mat=0.
        const r = this.options.radius;
        const spacing = 0.27;
        physics.spawnFluid(pos.x - r, pos.y - r, r * 2, r * 2, spacing, 0, 0x00aaff, 1.0, 800, 7);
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
