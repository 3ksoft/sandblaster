import type { Physics } from './Physics';
import { MPM_MAX_PARTICLES } from './types';
import type { Vec2 } from '../core/types';
import { deserializeObstacle } from './Codec';

export class PhysicsUtils {
    static isAreaOccupied(physics: Physics, pos: Vec2, radius: number, ignoreIndices: number[] = []): boolean {
        for (const idx of physics.activeParticleIndices) {
            if (ignoreIndices.includes(idx)) continue;
            const p = physics.getParticle(idx);
            const dx = p.pos[0]! - pos.x;
            const dy = p.pos[1]! - pos.y;
            const distSq = dx * dx + dy * dy;
            const minSq = (radius + p.radius) * (radius + p.radius);
            if (distSq < minSq * 0.95) return true;
        }
        return false;
    }

    static isMpmAreaOccupied(physics: Physics, pos: Vec2, radius: number): boolean {
        const num = physics.state.numMpmParticles;
        if (num === 0) return false;
        
        const view = physics.state.mpmParticlesView;
        const rSq = radius * radius;
        
        for (let i = num - 1; i >= 0; i--) {
            const mass = view.getFloat32(i * 80 + 64, true);
            if (mass <= 0) continue;
            
            const px = view.getFloat32(i * 80 + 32, true);
            if (Math.abs(px - pos.x) > radius) continue;
            
            const py = view.getFloat32(i * 80 + 36, true);
            if (Math.abs(py - pos.y) > radius) continue;
            
            const dx = px - pos.x;
            const dy = py - pos.y;
            if (dx * dx + dy * dy < rSq) return true;
        }
        return false;
    }

    static async findAnchor(physics: Physics, pos: Vec2, ignoreIndices: number[] = []): Promise<{ pos: Vec2; type: 'obstacle' | 'particle'; targetIdx?: number; radius?: number } | null> {
        const posArr = new Float32Array([pos.x, pos.y]);

        // 1. Spróbuj znaleźć najbliższą cząsteczkę XPBD przez GPU Query
        const pRes = await physics.queryRadius(posArr, 0.6, 0xFFFFFFFF, 'xpbd');
        if (pRes.count > 0) {
            let nearestIdx = -1;
            let minDistSq = Infinity;
            for (let i = 0; i < pRes.count && i < 16; i++) {
                const idx = pRes.hits[i]!;
                if (ignoreIndices.includes(idx)) continue;
                const pObj = physics.getParticle(idx);
                const dx = pObj.pos[0]! - pos.x;
                const dy = pObj.pos[1]! - pos.y;
                const d2 = dx * dx + dy * dy;
                if (d2 < minDistSq) {
                    minDistSq = d2;
                    nearestIdx = idx;
                }
            }
            if (nearestIdx !== -1) {
                const p = physics.getParticle(nearestIdx);
                return {
                    pos: { x: p.pos[0]!, y: p.pos[1]! },
                    type: 'particle',
                    targetIdx: nearestIdx,
                    radius: p.radius
                };
            }
        }

        // 2. Spróbuj znaleźć najbliższą przeszkodę SDF przez GPU Query + projekcja CPU
        const oRes = await physics.queryRadius(posArr, 0.6, 0xFFFFFFFF, 'obstacle');
        if (oRes.count > 0) {
            const idx = oRes.hits[0]!;
            const obs = deserializeObstacle(physics.state.obstaclesView, idx * 32);
            const obsPos = { x: obs.pos[0]!, y: obs.pos[1]! };
            const rot = obs.rotation;
            const shapeType = obs.object_data & 0xFF;
            const p = obs.params;

            const s = Math.sin(-rot), c = Math.cos(-rot);
            const dx = pos.x - obsPos.x, dy = pos.y - obsPos.y;
            const lx = dx * c - dy * s, ly = dx * s + dy * c;

            const getD = (px: number, py: number) => {
                if (shapeType === 0) return Math.sqrt(px * px + py * py) - p[0]!;
                const qx = Math.abs(px) - (p[0]!), qy = Math.abs(py) - (p[1]!);
                if (shapeType === 1) return Math.max(qx, 0) + Math.max(qy, 0) + Math.min(Math.max(qx, qy), 0);
                if (shapeType === 2) return -(Math.max(qx, 0) + Math.max(qy, 0) + Math.min(Math.max(qx, qy), 0));
                const r = p[2]!;
                const kx = Math.abs(px) - (p[0]!) + r, ky = Math.abs(py) - (p[1]!) + r;
                return Math.min(Math.max(kx, ky), 0.0) + Math.sqrt(Math.max(kx, 0) ** 2 + Math.max(ky, 0) ** 2) - r;
            };

            const dist = getD(lx, ly);
            const h = 0.001;
            const nx = (getD(lx + h, ly) - dist) / h;
            const ny = (getD(lx, ly + h) - dist) / h;
            const mag = Math.sqrt(nx * nx + ny * ny) || 1;
            const wnx = (nx / mag) * Math.cos(rot) - (ny / mag) * Math.sin(rot);
            const wny = (nx / mag) * Math.sin(rot) + (ny / mag) * Math.cos(rot);

            return {
                pos: { x: pos.x - wnx * dist, y: pos.y - wny * dist },
                type: 'obstacle',
                radius: 0
            };
        }

        return null;
    }

    static spawnFluid(physics: Physics, x: number, y: number, w: number, h: number, spacing: number, type_mat: number, color: number, mass: number, bulk: number, gamma: number, avoidExisting: boolean = true) {
        for (let ix = x; ix < x + w; ix += spacing) {
            for (let iy = y; iy < y + h; iy += spacing) {
                const cap = physics.state.mpmCap;
                if (cap <= 0 && physics.numMpmParticles >= MPM_MAX_PARTICLES) return;
                const px = ix + (Math.random() - 0.5) * spacing * 0.5;
                const py = iy + (Math.random() - 0.5) * spacing * 0.5;

                const checkPos = { x: px, y: py };
                if (this.isAreaOccupied(physics, checkPos, spacing * 0.4)) continue;
                if (avoidExisting && this.isMpmAreaOccupied(physics, checkPos, spacing * 0.5)) continue;

                let i: number;
                if (cap > 0 && physics.numMpmParticles >= cap) {
                    // Recycle the oldest slot (FIFO) and flag it for re-upload.
                    i = physics.state.mpmWriteHead;
                    physics.state.mpmWriteHead = (i + 1) % cap;
                    physics.state.mpmDirtySlots.push(i);
                } else {
                    i = physics.numMpmParticles++;
                }
                physics.state.setMpmParticle(i, {
                    pos: [px, py],
                    vel: [0, 0],
                    C0: [0, 0],
                    C1: [0, 0],
                    F0: [1, 0],
                    F1: [0, 1],
                    mass,
                    // Volume = area each particle represents (spacing²), so rest density
                    // rho0 = mass/volume matches the measured grid density at spawn (J=1).
                    volume: spacing ** 2,
                    type_mat,
                    J: 1.0,
                    color,
                    bulkModulus: bulk,
                    gamma,
                    _pad_volume: 0
                });
            }
        }
    }

    static eraseMpmRadius(physics: Physics, pos: Vec2, radius: number) {
        physics.state.eraseActive = true;
        physics.state.eraseRadiusSq = radius * radius;
        physics.state.erasePos.set([pos.x, pos.y]);
    }

    static clearMpm(physics: Physics) {
        physics.numMpmParticles = 0;
        physics.state.mpmWriteHead = 0;
        physics.state.mpmDirtySlots.length = 0;
    }
}
