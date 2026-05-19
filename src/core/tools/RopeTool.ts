import { world, type Entity } from '../ecs';
import { addObject } from '../EntityFactory';
import { RopeSystem } from '../RopeSystem';
import { Tool } from './Tool';
import type { Vec2 } from '../types';

export class RopeTool extends Tool {
    ropeMode: 'auto' | 'manual' = 'auto';
    activeRope: Entity | null = null;
    private activeAnchorQuery = false;
    showGizmo = false;
    lastGizmoPos: Vec2 = { x: 0, y: 0 };
    lastGizmoColor: string = "rgba(0,0,0,0)";

    cancelRope() {
        if (!this.activeRope) return;
        const rope = this.activeRope.physicsRope!;
        
        for (const segId of rope.segments) {
            const seg = world.entities.find(e => e.id === segId);
            if (seg) world.remove(seg);
        }
        
        const constraints = world.entities.filter(e => 
            e.physicsConstraint && 
            (rope.segments.includes(e.physicsConstraint.targetA) || 
            (typeof e.physicsConstraint.targetB === 'string' && rope.segments.includes(e.physicsConstraint.targetB)))
        );
        for (const c of constraints) world.remove(c);
        
        world.remove(this.activeRope);
        this.activeRope = null;
        this.engine.onRopeStateChange?.();
    }

    override deactivate() {
        this.cancelRope();
    }

    override async onMouseDown(e: MouseEvent, pos: Vec2) {
        if (e.button === 1) {
            e.preventDefault();
            this.ropeMode = this.ropeMode === 'auto' ? 'manual' : 'auto';
            this.engine.onRopeStateChange?.();
            return;
        }
        if (e.button === 2) return;
        
        const ignore = this.activeRope ? this.activeRope.physicsRope!.segments.map(sId => {
            const ent = world.entities.find(e => e.id === sId);
            return ent?.physicsParticle?.index ?? -1;
        }) : [];
        
        const anchor = await this.engine.physics.findAnchor(pos, ignore);
        if (this.engine.tool !== 'rope') return;
        
        const pinPos: Vec2 = anchor ? { ...anchor.pos } : { ...pos };

        if (!this.activeRope) {
            const seg0 = addObject(this.engine.physics, 'dynamic', 'circle', pinPos, 0.05, 6);
            const seg1 = addObject(this.engine.physics, 'dynamic', 'circle', { x: pinPos.x + 0.01, y: pinPos.y + 0.01 }, 0.05, 6);
            
            if (!seg0 || !seg1) return;
            
            seg0.mass = 0.1;
            seg1.mass = 0.1;
            seg0.flags = (seg0.flags || 0) | 4; // Use collision group/mask logic if needed
            seg1.flags = (seg1.flags || 0) | 4;
            
            if (anchor?.type === 'obstacle') {
                seg0.mass = 0;
                seg0.isDirty = true;
            }

            const headTarget = anchor?.targetIdx !== undefined 
                ? world.entities.find(ent => ent.physicsParticle?.index === anchor.targetIdx)?.id || pinPos
                : pinPos;

            this.activeRope = world.add({
                id: Math.random().toString(36).substring(2, 9), 
                name: 'rope', 
                tags: ['rope', 'building'],
                editor_ui: { visible: true },
                physicsRope: {
                    headAnchor: { target: headTarget, offset: { x: 0, y: 0 } },
                    tailAnchor: { target: seg1.id!, offset: { x: 0, y: 0 } },
                    segments: [seg0.id!, seg1.id!], 
                    segmentLength: 0.1, 
                    compliance: 0.0001,
                }
            });

            const startRest = anchor?.radius !== undefined ? (0.05 + anchor.radius) : 0.05;
            RopeSystem.createLink(seg0.id!, typeof headTarget === 'string' ? headTarget : { ...headTarget }, startRest, 0);
            RopeSystem.createLink(seg0.id!, seg1.id!, 0.1, 0);
            this.engine.onRopeStateChange?.();
        } else {
            const rope = this.activeRope.physicsRope!;
            const lastId = rope.segments[rope.segments.length - 1]!;
            const lastEnt = world.entities.find(e => e.id === lastId);
            
            if (anchor && lastEnt && lastEnt.pos) {
                lastEnt.pos.x = anchor.pos.x;
                lastEnt.pos.y = anchor.pos.y;
                
                const targetB = anchor.targetIdx !== undefined 
                    ? world.entities.find(ent => ent.physicsParticle?.index === anchor.targetIdx)?.id || anchor.pos
                    : anchor.pos;
                
                const endRest = anchor.radius !== undefined ? (0.05 + anchor.radius) : 0.05;
                RopeSystem.createLink(lastId, typeof targetB === 'string' ? targetB : { ...targetB }, endRest, 0);
                
                if (anchor.type === 'obstacle') {
                    lastEnt.mass = 0;
                    lastEnt.isDirty = true;
                }
            }
            this.activeRope.tags = this.activeRope.tags?.filter(t => t !== 'building');
            this.activeRope = null;
            this.engine.onRopeStateChange?.();
        }
    }

    override async onMouseMove(e: MouseEvent, pos: Vec2) {
        if (this.activeAnchorQuery) return;
        this.activeAnchorQuery = true;
        
        const ignore = this.activeRope ? this.activeRope.physicsRope!.segments.map(sId => {
            const ent = world.entities.find(e => e.id === sId);
            return ent?.physicsParticle?.index ?? -1;
        }) : [];
        
        const anchor = await this.engine.physics.findAnchor(pos, ignore);
        this.activeAnchorQuery = false;
        if (this.engine.tool !== 'rope') return;

        const color = anchor ? (anchor.type === 'obstacle' ? "rgba(51, 102, 255, 0.8)" : "rgba(51, 255, 102, 0.8)") : "rgba(76, 76, 76, 0.5)";
        const gizmoPos = anchor ? { ...anchor.pos } : { ...pos };
        this.lastGizmoPos = gizmoPos;
        this.lastGizmoColor = color;
        this.showGizmo = true;
    }

    override onUpdate() {
        this.clearRenderables();
        if (this.showGizmo) {
            this.addRenderable({
                pos: { ...this.lastGizmoPos },
                collider: { shape: 'circle', pos: {x:0,y:0}, rotation: 0, scale: {x:1,y:1}, radius: 0.15 },
                tint: this.lastGizmoColor
            });
        }
    }

    override onWheel(e: WheelEvent) {
        if (this.activeRope) {
            if (this.ropeMode === 'auto') {
                this.ropeMode = 'manual';
                this.engine.onRopeStateChange?.();
            }
            e.preventDefault();
            const rope = this.activeRope.physicsRope!;
            if (e.deltaY < 0) {
                const lastId = rope.segments[rope.segments.length - 1]!;
                const last = world.entities.find(e => e.id === lastId);
                if (last && last.pos) {
                    const nextPos: Vec2 = { x: last.pos.x, y: last.pos.y + 0.1 };
                    const newSeg = addObject(this.engine.physics, 'dynamic', 'circle', nextPos, 0.05, 6);
                    if (!newSeg) return;
                    newSeg.mass = 0.1;
                    RopeSystem.createLink(lastId, newSeg.id!, rope.segmentLength, rope.compliance);
                    rope.segments.push(newSeg.id!);
                    this.engine.onRopeStateChange?.();
                }
            } else if (rope.segments.length > 2) {
                const removedId = rope.segments.pop();
                if (removedId) {
                    const removed = world.entities.find(e => e.id === removedId);
                    if (removed) world.remove(removed);
                    const c = world.entities.find(ent => ent.physicsConstraint && (ent.physicsConstraint.targetA === removedId || ent.physicsConstraint.targetB === removedId));
                    if (c) world.remove(c);
                    this.engine.onRopeStateChange?.();
                }
            }
        }
    }

    override onContextMenu(e: MouseEvent) {
        if (this.activeRope) {
            e.preventDefault();
            this.cancelRope();
        }
    }
}
