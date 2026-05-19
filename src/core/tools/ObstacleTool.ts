import { addObject } from '../EntityFactory';
import { Tool } from './Tool';
import type { Schema } from './Schema';
import type { Vec2 } from '../types';

export class ObstacleTool extends Tool {
    constructor(engine: any) {
        super(engine);
        this.options = {
            friction: 0.5,
            restitution: 0.0,
            appearance: 1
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
            const w = Math.abs(pos.x - this.startPos.x);
            const h = Math.abs(pos.y - this.startPos.y);
            const cx = Math.min(pos.x, this.startPos.x) + w / 2;
            const cy = Math.min(pos.y, this.startPos.y) + h / 2;
            
            const color = "rgba(51, 255, 51, 0.5)";
            const shape = this.engine.placement?.shape;
            if (shape === 'circle') {
                this.addRenderable({
                    pos: { x: cx, y: cy },
                    collider: { shape: 'circle', pos: {x:0, y:0}, rotation: 0, scale: {x:1, y:1}, radius: Math.max(w, h) / 2 },
                    tint: color
                });
            } else {
                this.addRenderable({
                    pos: { x: cx, y: cy },
                    collider: { shape: 'box', pos: {x:0, y:0}, rotation: 0, scale: {x:1, y:1}, halfSize: { x: w/2, y: h/2 } },
                    tint: color
                });
            }
        }
    }

    onMouseUp() {
        if (!this.isDragging) return;
        this.isDragging = false;
        
        const pos = this.engine.mouse;
        const placement = this.engine.placement;
        if (placement && placement.shape) {
            const w = Math.abs(pos.x - this.startPos.x);
            const h = Math.abs(pos.y - this.startPos.y);
            
            if (w < 0.1 && h < 0.1) return;

            const center: Vec2 = {
                x: Math.min(pos.x, this.startPos.x) + w / 2,
                y: Math.min(pos.y, this.startPos.y) + h / 2
            };

            const radius = placement.shape === 'circle' ? Math.max(w, h) / 2 : undefined;
            
            const ent = addObject(this.engine.physics, 'obstacle', placement.shape, center, radius, this.options.appearance);
            if (ent) {
                ent.friction = this.options.friction;
                if (ent.scale && (placement.shape === 'box' || placement.shape === 'rounded_box' || placement.shape === 'inverted_box')) {
                    ent.scale.x = w;
                    ent.scale.y = h;
                }
                ent.isDirty = true;
            }
        }
    }

    override toolOptions(): Schema {
        return {
            friction: { label: 'Friction', type: 'number', min: 0, max: 1, step: 0.05, default: 0.5 },
            restitution: { label: 'Restitution', type: 'number', min: 0, max: 1, step: 0.05, default: 0 },
            appearance: { label: 'Appearance', type: 'number', min: 1, max: 7, step: 1, default: 1 }
        };
    }
}
