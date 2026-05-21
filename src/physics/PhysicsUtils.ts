import type { Physics } from "./Physics";
import type { Vec2 } from "@/core/types";
import { MPM_MAX_PARTICLES } from "../types";


export function spawnFluid(
	physics: Physics,
	x: number, y: number, w: number, h: number, spacing: number,
	type_mat: number, color: number, mass: number,
	avoidExisting: boolean = true,
) {
	for (let ix = x; ix < x + w; ix += spacing) {
		for (let iy = y; iy < y + h; iy += spacing) {
			const cap = physics.state.mpmCap;
			if (cap <= 0 && physics.numMpmParticles >= MPM_MAX_PARTICLES) return;
			const px = ix + (Math.random() - 0.5) * spacing * 0.5;
			const py = iy + (Math.random() - 0.5) * spacing * 0.5;

			const checkPos = { x: px, y: py };

			let i: number;
			if (cap > 0 && physics.numMpmParticles >= cap) {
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
				volume: spacing ** 2,
				type_mat,
				J: 1.0,
				color,
			});
		}
	}
}

export function eraseMpmRadius(physics: Physics, pos: Vec2, radius: number) {
	physics.state.eraseActive = true;
	physics.state.eraseRadiusSq = radius * radius;
	physics.state.erasePos.set([pos.x, pos.y]);
}

export function clearMpm(physics: Physics) {
	physics.numMpmParticles = 0;
	physics.state.mpmWriteHead = 0;
	physics.state.mpmDirtySlots.length = 0;
}

export function setMpmCap(physics: Physics, cap: number) {
	physics.state.mpmCap = Math.min(Math.max(0, cap | 0), MPM_MAX_PARTICLES);
}
