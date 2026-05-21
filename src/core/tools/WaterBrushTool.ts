import { Tool } from './Tool';
import type { Vec2 } from '../types';
import type { Schema } from './Schema';

import { defaultParamValues } from '../SimParams';

export class WaterBrushTool extends Tool {
    isDragging = false;

        constructor(engine: any) {
        super(engine);
        this.options = { radius: 1.0, avoidExisting: true } ;
    }

    override toolOptions(): Schema {
        return {
            radius: { label: 'Radius', type: 'number', min: 0.1, max: 5.0, step: 0.1, default: 1.0 },
            avoidExisting: { label: 'Unikaj nakładania', type: 'boolean', default: true }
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
        // Spawnowanie zunifikowanych kropli wody MPM (APIC) na GPU przy użyciu aktywnych ustawień ściśliwości z DevTools
        const r = this.options.radius;
        const spacing = 0.27;
        const defaults = defaultParamValues();
        const bulk = (window as any).mpmBulkModulus || defaults.mpmBulkModulus;
        const gamma = (window as any).mpmGamma || defaults.mpmGamma;
        physics.spawnFluid(pos.x - r, pos.y - r, r * 2, r * 2, spacing, 0, 0x00aaff, 0.33, bulk, gamma, this.options.avoidExisting);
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
                    scale: { x: 1, y: 1},
                    radius: this.options.radius
                },
                tint: "rgba(60, 140, 220, 0.3)"
            });
        }
    }
}
