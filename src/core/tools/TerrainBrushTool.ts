import { Tool } from './Tool';
import { world, type Entity } from '../ecs';
import type { Vec2 } from '../types';
import type { Schema } from './Schema';
import { addObject } from '../EntityFactory';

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
        const physics = this.engine.physics;
        const radius = this.options.radius;
        const radiusSq = radius * radius;

        if (this.options.action === 'dig') {
            const toRemove = new Set<Entity>();

            // Find all active particles within the brush radius
            for (const idx of physics.activeParticleIndices) {
                const p = physics.getParticle(idx);
                const dx = p.pos[0]! - pos.x;
                const dy = p.pos[1]! - pos.y;
                if (dx * dx + dy * dy <= radiusSq) {
                    const ent = world.entities.find(e => e.physicsParticle?.index === idx);
                    if (ent) {
                        toRemove.add(ent);
                    }
                }
            }

            if (toRemove.size === 0) return;

            // Find and remove associated constraints
            const toRemoveIds = new Set(Array.from(toRemove).map(e => e.id!));
            const constraintsToRemove = world.entities.filter(e =>
                e.physicsConstraint &&
                (toRemoveIds.has(e.physicsConstraint.targetA) ||
                 (typeof e.physicsConstraint.targetB === 'string' && toRemoveIds.has(e.physicsConstraint.targetB)))
            );

            for (const c of constraintsToRemove) {
                world.remove(c);
            }

            for (const ent of toRemove) {
                world.remove(ent);
            }
        } else if (this.options.action === 'add_rock') {
            const spacing = 0.25;
            const px = pos.x + (Math.random() - 0.5) * radius * 1.5;
            const py = pos.y + (Math.random() - 0.5) * radius * 1.5;

            const dx = px - pos.x;
            const dy = py - pos.y;
            if (dx * dx + dy * dy <= radiusSq) {
                const occupied = Array.from(world.entities).some(ent => 
                    ent.pos && Math.hypot(ent.pos.x - px, ent.pos.y - py) < spacing
                );
                if (!occupied) {
                    const ent = addObject(physics, 'dynamic', 'circle', { x: px, y: py }, 0.12, 3); // 3 = Wood (Brown) appearance
                    if (ent) {
                        ent.mass = 0.3;
                        ent.friction = 0.8;
                        ent.isDirty = true;
                    }
                }
            }
        }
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
                tint: "rgba(255, 51, 51, 0.2)"
            });
        }
    }
}
