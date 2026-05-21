import { Tool } from './Tool';
import type { Vec2 } from '../types';
import type { Schema } from './Schema';

export class GasBrushTool extends Tool {
    isDragging = false;

    constructor(engine: any) {
        super(engine);
        this.options = { radius: 1.0, action: 'add_methane', avoidExisting: true };
    }

    override toolOptions(): Schema {
        return {
            radius: { label: 'Radius', type: 'number', min: 0.1, max: 5.0, step: 0.1, default: 1.0 },
            action: { label: 'Action', type: 'enum', options: ['add_methane', 'ignite'], default: 'add_methane' },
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
        const physics = this.engine.physics;
        if (physics) physics.state.eraseActive = false;
    }

    override deactivate() {
        super.deactivate();
        const physics = this.engine.physics;
        if (physics) physics.state.eraseActive = false;
    }

    private applyBrush(pos: Vec2) {
        const physics = this.engine.physics;
        if (!physics) return;

        const r = this.options.radius;

        if (this.options.action === 'add_methane') {
            // Spawnowanie cząsteczek ściśliwego, lekkiego gazu metanu MPM (type_mat = 2u, zielony)
            const spacing = 0.27;
            physics.spawnFluid(pos.x - r, pos.y - r, r * 2, r * 2, spacing, 2, 0x55aa22, 0.2, 50, 1.4, this.options.avoidExisting);
        } else if (this.options.action === 'ignite') {
            // Aktywacja zapłonu termicznego w promieniu pędzla (tryb eraseActive = 2u)
            physics.state.eraseActive = true;
            physics.state.eraseRadiusSq = r * r;
            physics.state.erasePos.set([pos.x, pos.y]);
            // Zastępujemy standardowe usuwanie (1u) wartością zapłonu (2u) bezpośrednio w pętli fizycznej
            physics.device.queue.writeBuffer(physics.physicsDataBuffer, 0, new Uint32Array([0])); // reset standard erase
        }
    }

    override onUpdate() {
        this.clearRenderables();
        if (this.engine.mouse) {
            const tint = this.options.action === 'ignite'
                ? "rgba(255, 130, 40, 0.3)"
                : "rgba(160, 220, 80, 0.3)";
            this.addRenderable({
                pos: { ...this.engine.mouse },
                collider: {
                    shape: 'circle',
                    pos: { x: 0, y: 0 },
                    rotation: 0,
                    scale: { x: 1, y: 1 },
                    radius: this.options.radius
                },
                tint
            });
        }
    }
}
