import { addObject } from '../EntityFactory';
import { Tool } from './Tool';
import type { Schema } from './Schema';
import type { Vec2 } from '../types';

export class ParticleTool extends Tool {
    constructor(engine: any) {
        super(engine);
        this.options = {
            mass: 1.0,
            friction: 0.5,
            radius: 0.5,
            appearance: 2
        };
    }

    isDragging = false;
    startPos: Vec2 = { x: 0, y: 0 };

    onMouseDown(e: MouseEvent, pos: Vec2) {
        if (e.button !== 0) return;
        this.isDragging = true;
        this.startPos = { ...pos };
    }

    onMouseMove(e: MouseEvent, pos: Vec2) {
        // Visuals handled in onUpdate
    }

    override onUpdate() {
        this.clearRenderables();
        if (this.isDragging) {
            const pos = this.engine.mouse;
            const dx = pos.x - this.startPos.x;
            const dy = pos.y - this.startPos.y;
            const r = Math.max(0.1, Math.sqrt(dx * dx + dy * dy));
            this.addRenderable({
                pos: { ...this.startPos },
                collider: { shape: 'circle', pos: {x:0,y:0}, rotation: 0, scale: {x:1, y:1}, radius: r },
                tint: "rgba(51, 128, 255, 0.5)"
            });
        }
    }

    onMouseUp() {
        if (!this.isDragging) return;
        this.isDragging = false;
        const pos = this.engine.mouse;
        const placement = this.engine.placement;

        if (placement && placement.shape) {
            const dx = pos.x - this.startPos.x;
            const dy = pos.y - this.startPos.y;
            const dist = Math.sqrt(dx * dx + dy * dy);
            const radius = Math.max(0.1, dist);

            const ent = addObject(this.engine.physics, 'dynamic', placement.shape, this.startPos, radius, this.options.appearance);
            if (ent) {
                ent.mass = this.options.mass;
                ent.friction = this.options.friction;
                ent.isDirty = true;
            }
        }
    }

    override toolOptions(): Schema {
        return {
            mass: { label: 'Mass', type: 'number', min: 0, step: 0.1, default: 1.0 },
            friction: { label: 'Friction', type: 'number', min: 0, max: 1, step: 0.05, default: 0.5 },
            radius: { label: 'Radius', type: 'number', min: 0.1, step: 0.1, default: 0.5 },
            appearance: { label: 'Appearance', type: 'number', min: 1, max: 7, step: 1, default: 2 }
        };
    }
}
