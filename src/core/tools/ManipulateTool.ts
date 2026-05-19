import { world } from '../ecs';
import { Tool } from './Tool';
import type { Vec2 } from '../types';

const DRAG_RADIUS     = 1.;    // world units
const DRAG_COMPLIANCE = 1e-2;  // spring stiffness; lower = stiffer grab

export class ManipulateTool extends Tool {
    isDragging = false;
    isBoxSelecting = false;
    boxStart: Vec2 = { x: 0, y: 0 };
    boxEnd:   Vec2 = { x: 0, y: 0 };
    dragPos:  Vec2 = { x: 0, y: 0 };

    private dragConstraints: { constraintIdx: number }[] = [];

    onMouseDown(e: MouseEvent, pos: Vec2) {
        if (e.button !== 0) return;

        const clickedEnt = world.entities.find(ent =>
            ent.pos && Math.hypot(ent.pos.x - pos.x, ent.pos.y - pos.y) < 0.6
        );

        if (clickedEnt) {
            if (e.shiftKey) {
                if (this.engine.selectedEntities.has(clickedEnt)) {
                    this.engine.selectedEntities.delete(clickedEnt);
                } else {
                    this.engine.selectedEntities.add(clickedEnt);
                }
            } else {
                if (!this.engine.selectedEntities.has(clickedEnt)) {
                    this.engine.selectedEntities.clear();
                    this.engine.selectedEntities.add(clickedEnt);
                }
            }
            this.dragPos = { ...pos };
            this.isDragging = true;
            this.createDragConstraints(pos);
        } else {
            if (!e.shiftKey) this.engine.selectedEntities.clear();
            this.isBoxSelecting = true;
            this.boxStart = { ...pos };
            this.boxEnd   = { ...pos };
        }
        this.engine.onSelectionChanged?.(Array.from(this.engine.selectedEntities));
    }

    onMouseMove(e: MouseEvent, pos: Vec2) {
        if (this.isDragging) {
            this.dragPos = { ...pos };
            for (const { constraintIdx } of this.dragConstraints) {
                this.engine.physics.updateConstraintAnchor(constraintIdx, pos.x, pos.y);
            }
        } else if (this.isBoxSelecting) {
            this.boxEnd = { ...pos };
        }
    }

    onMouseUp() {
        if (this.isBoxSelecting) {
            const minX = Math.min(this.boxStart.x, this.boxEnd.x);
            const maxX = Math.max(this.boxStart.x, this.boxEnd.x);
            const minY = Math.min(this.boxStart.y, this.boxEnd.y);
            const maxY = Math.max(this.boxStart.y, this.boxEnd.y);
            for (const ent of world.entities) {
                if (ent.pos && ent.pos.x >= minX && ent.pos.x <= maxX && ent.pos.y >= minY && ent.pos.y <= maxY) {
                    this.engine.selectedEntities.add(ent);
                }
            }
            this.engine.onSelectionChanged?.(Array.from(this.engine.selectedEntities));
        }
        this.isDragging = false;
        this.isBoxSelecting = false;
        this.releaseDragConstraints();
    }

    override deactivate() {
        this.releaseDragConstraints();
        this.isDragging = false;
    }

    override onUpdate() {
        this.clearRenderables();
        if (this.isBoxSelecting) {
            const w  = Math.abs(this.boxEnd.x - this.boxStart.x);
            const h  = Math.abs(this.boxEnd.y - this.boxStart.y);
            const cx = Math.min(this.boxStart.x, this.boxEnd.x) + w / 2;
            const cy = Math.min(this.boxStart.y, this.boxEnd.y) + h / 2;
            this.addRenderable({ frame: { x: cx, y: cy, w, h }, tint: 'rgba(255, 255, 255, 0.2)' });
        }
    }

    private createDragConstraints(pos: Vec2) {
        const mx  = pos.x;
        const my  = pos.y;
        const rSq = DRAG_RADIUS * DRAG_RADIUS;

        for (const pIdx of this.engine.physics.activeParticleIndices) {
            const p = this.engine.physics.getParticle(pIdx);
            if (p.mass <= 0) continue; // skip static

            const px = p.pos[0]!;
            const py = p.pos[1]!;
            const dx = mx - px;
            const dy = my - py;
            const distSq = dx * dx + dy * dy;
            if (distSq >= rSq) continue;

            const [cIdx] = this.engine.physics.allocateConstraints(1);
            if (cIdx === undefined) break;

            // restValue = current distance → spring sits at natural length at grab time
            const restValue = Math.sqrt(distSq);
            this.engine.physics.setConstraint(
                cIdx, pIdx, -1, -1,
                0,          // color 0: anchor constraints don't conflict (single-particle)
                3,          // type 3 = anchor to world point
                restValue,
                DRAG_COMPLIANCE,
                new Float32Array([mx, my])
            );
            this.dragConstraints.push({ constraintIdx: cIdx });
        }
    }

    private releaseDragConstraints() {
        if (this.dragConstraints.length === 0) return;
        this.engine.physics.releaseConstraints(this.dragConstraints.map(d => d.constraintIdx));
        this.dragConstraints = [];
    }
}
