import { Tool } from './Tool'
import { world } from '../ecs';
import type { Vec2 } from '../types';
import type { Schema } from './Schema';
import { markRaw } from 'vue';

export class FluidTool extends Tool {
    constructor(engine: any) {
        super(engine);
        this.options = {
            radius: 1.5,
            rate: 5,
            mode: 'emitter' 
        };
    }

    override toolOptions(): Schema {
        return {
            radius: { label: 'Radius', type: 'number', min: 0.1, step: 0.1, default: 1.5 },
            rate: { label: 'Rate', type: 'number', min: 1, max: 10, step: 1, default: 5 },
            mode: { label: 'Mode', type: 'enum', options: ['emitter', 'absorber'], default: 'emitter' }
        };
    }

    override onMouseDown(e: MouseEvent, pos: Vec2) {
        if(e.button !== 0 && e.button !== 2) return;
        
        const placement = this.engine.placement;
        if (!placement || placement.type !== 'fluid') return;
        
        let matType = 0;
        let color = 0x00aaff;
        let bulk = 800;
        let gamma = 7;
        let mass = 1.0;

        if (placement.subtype === 'sand') {
            matType = 0; color = 0xffd166; bulk = 800; gamma = 7; mass = 0.5;
        } else if (placement.subtype === 'jello') {
            matType = 2; color = 0xef476f; bulk = 400; gamma = 4; mass = 1.0;
        } else if (placement.subtype === 'oil') {
            matType = 1; color = 0x222222; bulk = 150; gamma = 5; mass = 0.7;
        }

        world.add(markRaw({
            id: Math.random().toString(36).substring(2, 9),
            name: `fluid_${this.options.mode}_${placement.subtype}`,
            tags: ['special'],
            pos: { ...pos },
            rotation: 0,
            scale: { x: 1, y: 1 },
            fluidEmitter: {
                radius: this.options.radius,
                rate: this.options.rate,
                type_mat: matType,
                color: color,
                mass: mass,
                bulk: bulk,
                gamma: gamma,
                mode: this.options.mode
            },
            editor_ui: { visible: true }
        }));
    }

    override onUpdate() {
        this.clearRenderables();
        if (!this.engine.mouse) return;

        const color = this.options.mode === 'emitter' ? "rgba(0, 153, 255, 0.4)" : "rgba(255, 51, 51, 0.4)";
        this.addRenderable({
            pos: { ...this.engine.mouse },
            collider: { shape: 'circle', pos: {x:0,y:0}, rotation: 0, scale: {x:1,y:1}, radius: this.options.radius },
            tint: color
        });
    }
}
