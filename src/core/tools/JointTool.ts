import { world } from '../ecs';
import { Tool } from './Tool';
import type { Schema } from './Schema';
import type { Vec2 } from '../types';

export class JointTool extends Tool {
    constructor(engine: any) {
        super(engine);
        this.options = {
            compliance: 0.0001,
            unbreakable: false,
            durability: 100
        };
    }

    activeJointPoints: { id?: string, pos?: Vec2 }[] = [];
    private activeAnchorQuery = false;
    showGizmo = false;
    lastGizmoPos: Vec2 = { x: 0, y: 0 };
    lastGizmoColor: string = "rgba(0,0,0,0)";

    cancelJoint() {
        this.activeJointPoints = [];
    }

    override deactivate() {
        this.cancelJoint();
    }

    override async onMouseDown(e: MouseEvent, pos: Vec2) {
        const placement = this.engine.placement;
        if (!placement || placement.type !== 'joint' || !placement.subtype) return;
        if (e.button === 2) return;
        
        const physics = this.engine.physics;
        const anchor = await physics.findAnchor(pos);
        
        if (this.engine.tool !== 'joint') return;

        const subtype = placement.subtype;
        const reqPoints = (subtype === 'angular' || subtype === 'area') ? 3 : 2;
        
        let pointId: string | undefined = undefined;
        let pointPos: Vec2 | undefined = undefined;

        if (anchor && anchor.targetIdx !== undefined) {
            const found = world.entities.find(ent => ent.physicsParticle?.index === anchor.targetIdx);
            if (found) {
                pointId = found.id;
            } else {
                pointPos = { ...anchor.pos };
            }
        } else if (anchor && anchor.type === 'obstacle') {
            // Try to find the specific obstacle entity for dynamic pinning
            const obsQuery = await physics.queryRadius(new Float32Array([anchor.pos.x, anchor.pos.y]), 0.1, 0xFFFFFFFF, 'obstacle');
            if (obsQuery.count > 0) {
                // Currently we don't have a direct back-map for obstacle buffer index -> entity id,
                // so we pin to the static coordinate returned by findAnchor
                pointPos = { ...anchor.pos };
            } else {
                pointPos = { ...anchor.pos };
            }
        } else {
            pointPos = anchor ? { ...anchor.pos } : { ...pos };
        }
        
        this.activeJointPoints.push({ id: pointId, pos: pointPos });

        if (this.activeJointPoints.length === reqPoints) {
            let cType = 0;
            let restValue = 0;
            
            const p1 = this.activeJointPoints[0]!;
            const p2 = this.activeJointPoints[1]!;
            const p3 = this.activeJointPoints[2];

            if (subtype === 'anchor') cType = 3;
            else if (subtype === 'distance') cType = 0;
            else if (subtype === 'inequality') cType = 4;
            else if (subtype === 'angular') cType = 1;
            else if (subtype === 'area') cType = 2;

            const tA = p1.id;
            const tB = p2.id || p2.pos!;
            const tC = p3?.id;

            if (!tA) {
                console.warn("[JointTool] Joint requires at least one dynamic entity (targetA).");
                this.activeJointPoints = [];
                return;
            }

            const getEntPos = (id: string) => world.entities.find(e => e.id === id)?.pos;
            const posA = getEntPos(p1.id!) || p1.pos!;
            const posB = (typeof tB === 'string' ? getEntPos(tB) : tB)!;

            if (subtype === 'anchor') {
                restValue = 0;
            } else if (subtype === 'distance' || subtype === 'inequality') {
                restValue = Math.hypot(posA.x - posB.x, posA.y - posB.y);
            } else if (subtype === 'angular' && p3) {
                const posC = (p3.id ? getEntPos(p3.id) : p3.pos)!;
                const v0 = { x: posA.x - posB.x, y: posA.y - posB.y };
                const v2 = { x: posC.x - posB.x, y: posC.y - posB.y };
                restValue = Math.atan2(v0.x * v2.y - v0.y * v2.x, v0.x * v2.x + v0.y * v2.y);
            } else if (subtype === 'area' && p3) {
                const posC = (p3.id ? getEntPos(p3.id) : p3.pos)!;
                restValue = 0.5 * ((posB.x - posA.x) * (posC.y - posA.y) - (posB.y - posA.y) * (posC.x - posA.x));
            }

            world.add({
                id: Math.random().toString(36).substring(2, 9),
                name: `joint_${subtype}`,
                tags: ['constraint'],
                editor_ui: { visible: true },
                physicsConstraint: {
                    type: cType,
                    targetA: tA,
                    targetB: tB,
                    targetC: tC,
                    restValue: restValue,
                    compliance: this.options.compliance,
                    unbreakable: this.options.unbreakable,
                    durability: this.options.durability,
                    index: -1,
                    isDirty: true
                }
            });

            this.activeJointPoints = [];
        }
    }

    override async onMouseMove(e: MouseEvent, pos: Vec2) {
        if (this.activeAnchorQuery) return;
        this.activeAnchorQuery = true;
        
        const physics = this.engine.physics;
        const anchor = await physics.findAnchor(pos);
        
        this.activeAnchorQuery = false;
        if (this.engine.tool !== 'joint') return;

        const color = (anchor && anchor.type === 'particle') ? "rgba(51, 255, 102, 0.8)" : "rgba(255, 153, 51, 0.8)";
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
        if (this.activeJointPoints.length > 0) {
            const p1 = this.activeJointPoints[this.activeJointPoints.length - 1]!;
            const getEntPos = (id: string) => world.entities.find(e => e.id === id)?.pos;
            const start = p1.id ? getEntPos(p1.id) : p1.pos;
            if (start && this.engine.mouse) {
                const end = this.engine.mouse;
                const dx = end.x - start.x; const dy = end.y - start.y;
                this.addRenderable({
                    frame: { x: start.x + dx/2, y: start.y + dy/2, w: Math.hypot(dx, dy), h: 0.05 },
                    rotation: Math.atan2(dy, dx),
                    tint: "rgba(255, 255, 255, 0.5)"
                });
            }
        }
    }

    override onContextMenu(e: MouseEvent) {
        if (this.activeJointPoints.length > 0) {
            e.preventDefault();
            this.cancelJoint();
        }
    }

    override toolOptions(): Schema {
        return {
            compliance: { label: 'Compliance', type: 'number', step: 0.0001, default: 0.0001 },
            unbreakable: { label: 'Unbreakable', type: 'boolean', default: false },
            durability: { label: 'Durability', type: 'number', default: 100 }
        };
    }
}
