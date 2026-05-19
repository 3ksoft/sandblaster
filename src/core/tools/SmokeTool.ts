import { Tool } from './Tool';
import { world } from '../ecs';
import type { Schema } from './Schema';
import type { Vec2 } from '../types';
import { markRaw } from 'vue';

export class SmokeTool extends Tool {
    constructor(engine: any) {
        super(engine);
        this.options = {
            radius: 1.5,
            density: 8.0,
            mode: 'emitter'
        };
    }

    override onMouseDown(e: MouseEvent, pos: Vec2) {
        if (e.button !== 0) return;
        
        world.add(markRaw({
            id: Math.random().toString(36).substring(2, 9),
            name: `smoke_${this.options.mode}`,
            tags: ['special'],
            pos: { ...pos },
            rotation: 0,
            scale: { x: 1, y: 1 },
            smokeGenerator: {
                density: this.options.density,
                radius: this.options.radius,
                color: { x: 0.5, y: 0.5 },
                mode: this.options.mode as 'emitter' | 'absorber'
            },
            editor_ui: { visible: true }
        }));
    }

    override onUpdate() {
        this.clearRenderables();
        const mouse = this.engine.mouse;
        if (mouse) {
            this.addRenderable({
                pos: { ...mouse },
                collider: { shape: 'circle', pos: {x:0,y:0}, rotation: 0, scale: {x:1,y:1}, radius: this.options.radius },
                tint: "rgba(128, 128, 128, 0.4)"
            });
        }
    }

    override toolOptions(): Schema {
        return {
            radius: { label: 'Radius', type: 'number', min: 0.1, step: 0.1, default: 1.5 },
            density: { label: 'Density', type: 'number', min: 0.1, step: 0.5, default: 8.0 },
            mode: { label: 'Mode', type: 'enum', options: ['emitter', 'absorber'], default: 'emitter' }
        };
    }
}