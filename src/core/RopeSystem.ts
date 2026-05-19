import { world } from './ecs';
import { addObject } from './EntityFactory';
import { Physics } from '../physics/Physics';
import type { Vec2 } from './types';

export const RopeSystem = {
    update: (physics: Physics, mouseWorld: Vec2) => {
        const mouseArr = new Float32Array([mouseWorld.x, mouseWorld.y]);
        for (const ropeEnt of world.entities.filter(e => e.physicsRope)) {
            const rope = ropeEnt.physicsRope!;
            if (rope.segments.length < 1) continue;

            const lastId = rope.segments[rope.segments.length - 1]!;
            const lastEnt = world.entities.find(e => e.id === lastId);
            if (!lastEnt || !lastEnt.pos) continue;

            if (ropeEnt.tags?.includes('building')) {
                lastEnt.pos.x = mouseWorld.x;
                lastEnt.pos.y = mouseWorld.y;
                if (lastEnt.physicsParticle) {
                    physics.updateParticlePos(lastEnt.physicsParticle.index, mouseArr);
                }
                
                const engine = (window as any).engine;
                const isAuto = engine && engine.tools && engine.tools['rope'] ? engine.tools['rope'].ropeMode === 'auto' : true;

                if (isAuto && rope.segments.length > 1) {
                    const prevId = rope.segments[rope.segments.length - 2]!;
                    const prevEnt = world.entities.find(e => e.id === prevId);
                    if (prevEnt && prevEnt.pos) {
                        let dist = Math.hypot(prevEnt.pos.x - mouseWorld.x, prevEnt.pos.y - mouseWorld.y);
                        
                        while (dist > rope.segmentLength * 1.1 && rope.segments.length < 100) {
                            const ratio = rope.segmentLength / dist;
                            const newPos: Vec2 = {
                                x: prevEnt.pos.x + (mouseWorld.x - prevEnt.pos.x) * ratio,
                                y: prevEnt.pos.y + (mouseWorld.y - prevEnt.pos.y) * ratio
                            };
                            const newSeg = addObject(physics, 'dynamic', 'circle', newPos, 0.05, 6);
                            if (!newSeg) break;
                            newSeg.name = `rope_seg_${ropeEnt.id}`;
                            newSeg.mass = 0.1;
                            newSeg.isDirty = true;

                            rope.segments.splice(rope.segments.length - 1, 0, newSeg.id!);

                            const oldC = world.entities.find(e => e.physicsConstraint && 
                                e.physicsConstraint.targetA === prevId && 
                                e.physicsConstraint.targetB === lastId);
                            if (oldC) world.remove(oldC);

                            RopeSystem.createLink(prevId, newSeg.id!, rope.segmentLength, rope.compliance);
                            RopeSystem.createLink(newSeg.id!, lastId, rope.segmentLength, rope.compliance);
                            if (engine && engine.onRopeStateChange) engine.onRopeStateChange();
                            
                            dist = Math.hypot(newPos.x - mouseWorld.x, newPos.y - mouseWorld.y);
                        }
                    }
                }
            }

            const headId = rope.segments[0]!;
            const headEnt = world.entities.find(e => e.id === headId);
            if (headEnt && headEnt.pos) {
                if (typeof rope.headAnchor.target !== 'string') {
                    headEnt.pos.x = rope.headAnchor.target.x + rope.headAnchor.offset.x;
                    headEnt.pos.y = rope.headAnchor.target.y + rope.headAnchor.offset.y;
                } else {
                    const targetEnt = world.entities.find(e => e.id === rope.headAnchor.target);
                    if (targetEnt && targetEnt.pos) {
                        headEnt.pos.x = targetEnt.pos.x + rope.headAnchor.offset.x;
                        headEnt.pos.y = targetEnt.pos.y + rope.headAnchor.offset.y;
                    }
                }
            }
        }
    },

    createLink: (aId: string, bTarget: string | Vec2, rest: number, compliance: number) => {
        world.add({
            id: Math.random().toString(36).substring(2, 9),
            name: 'rope_constraint',
            tags: ['constraint', 'rope'],
            physicsConstraint: {
                type: (typeof bTarget !== 'string') ? 3 : 0,
                targetA: aId,
                targetB: bTarget,
                restValue: rest,
                compliance: compliance,
                index: -1
            }
        });
    }
};