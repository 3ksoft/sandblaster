import { Tool } from './Tool';
import type { Vec2 } from '../types';
import type { Schema } from './Schema';

// brushType in GasSim: 1 = add methane, 2 = ignite.
const ACTION_TO_TYPE: Record<string, number> = { add_methane: 1, ignite: 2 };

export class GasBrushTool extends Tool {
    isDragging = false;

    constructor(engine: any) {
        super(engine);
        this.options = { radius: 1.0, action: 'add_methane' };
    }

    override toolOptions(): Schema {
        return {
            radius: { label: 'Radius', type: 'number', min: 0.1, max: 5.0, step: 0.1, default: 1.0 },
            action: { label: 'Action', type: 'enum', options: ['add_methane', 'ignite'], default: 'add_methane' }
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
        const sim = (this.engine as any).gas;
        if (sim) sim.setBrush(0, 0, 0, 0);
    }

    override deactivate() {
        super.deactivate();
        const sim = (this.engine as any).gas;
        if (sim) sim.setBrush(0, 0, 0, 0);
    }

    private applyBrush(pos: Vec2) {
        const sim = (this.engine as any).gas;
        if (!sim) return;
        const type = ACTION_TO_TYPE[this.options.action] ?? 0;
        sim.setBrush(pos.x, pos.y, this.options.radius, type);
    }

    override onUpdate() {
        this.clearRenderables();
        if (this.engine.mouse) {
            const tint = this.options.action === 'ignite'
                ? "rgba(255, 130, 40, 0.3)"
                : "rgba(160, 220, 80, 0.3)";
            this.addRenderable({
                pos: { ...this.engine.mouse },
                collider: {
                    shape: 'circle',
                    pos: { x: 0, y: 0 },
                    rotation: 0,
                    scale: { x: 1, y: 1 },
                    radius: this.options.radius
                },
                tint
            });
        }
    }
}
