import { world, type Entity } from './ecs';
import { Physics } from '../physics/Physics';
import { PhysicsUtils } from '../physics/PhysicsUtils';
import { markRaw } from 'vue';
import { BOUNDS } from './constants';
import type { Vec2, Sdf } from './types';

export const addObject = (physics: Physics, type: 'obstacle' | 'dynamic', shape: string, position: Vec2, customRadius?: number, appearance?: number): Entity | null => {
    const radius = customRadius ?? 0.5;
    
    if (type === 'dynamic' && PhysicsUtils.isAreaOccupied(physics, position, radius)) {
        return null;
    }

    const id = Math.random().toString(36).substring(2, 9);
    
    let collider: Sdf;
    if (shape === 'circle') {
        collider = { shape: 'circle', pos: { x: 0, y: 0 }, rotation: 0, scale: { x: 1, y: 1 }, radius };
    } else if (shape === 'box') {
        collider = { shape: 'box', pos: { x: 0, y: 0 }, rotation: 0, scale: { x: 1, y: 1 }, halfSize: { x: radius, y: 0.5 } };
    } else if (shape === 'rounded_box') {
        collider = { shape: 'rounded_box', pos: { x: 0, y: 0 }, rotation: 0, scale: { x: 1, y: 1 }, halfSize: { x: radius, y: 0.5 }, radius: 0.1 };
    } else {
        collider = { shape: 'circle', pos: { x: 0, y: 0 }, rotation: 0, scale: { x: 1, y: 1 }, radius };
    }

    const ent: Entity = {
        id, 
        name: `${type}_${shape}_${id}`,
        pos: { ...position },
        rotation: 0,
        scale: { x: 1, y: 1 },
        mass: type === 'dynamic' ? 1.0 : 0.0,
        friction: 0.5,
        appearance: appearance ?? (type === 'obstacle' ? 1 : 2),
        flags: 0,
        collider,
        editor_ui: { visible: true }
    };

    const rawEnt = markRaw(ent);
    world.add(rawEnt);
    return rawEnt;
};

export const createWorldBounds = (): Entity => {
    const ent: Entity = {
        id: 'world_bounds', 
        name: 'World Bounds',
        pos: { x: 0, y: 0 },
        rotation: 0,
        scale: { x: 1, y: 1 },
        mass: 0,
        friction: 0.1,
        appearance: 7,
        flags: 0,
        isDirty: true,
        collider: {
            shape: 'inverted_box',
            pos: { x: 0, y: 0 },
            rotation: 0,
            scale: { x: 1, y: 1 },
            halfSize: { x: BOUNDS.width / 2, y: BOUNDS.height / 2 }
        },
        editor_ui: { visible: true }
    };
    const rawEnt = markRaw(ent);
    world.add(rawEnt);
    return rawEnt;
};


export const createProceduralTerrain = (physics: Physics, startX: number, startY: number, cols: number, rows: number, spacing: number): Entity | null => {
    const pCount = cols * rows;
    const pIndices = physics.allocateParticles(pCount);
    if (pIndices.length < pCount) return null;

    const vertices: number[] = [];
    const uvs: number[] = [];
    const particleIndices = pIndices;
    const constraintIndices: number[] = [];
    const indices: number[] = [];

    // 1. Spawn particles directly in GPU buffers
    for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
            const px = startX + x * spacing;
            const py = startY - y * spacing;

            const localIdx = y * cols + x;
            const pIdx = pIndices[localIdx]!;

            physics.setParticle(
                pIdx,
                new Float32Array([px, py]),
                new Float32Array([px, py]),
                0.2,
                0.6,
                0.05,
                3, // Wood (Brown) appearance representation for dynamic soil
                0
            );

            vertices.push(px, py);
            uvs.push(x / (cols - 1), y / (rows - 1));
        }
    }

    const edges = new Set<string>();
    const addLink = (idxA: number, idxB: number) => {
        const a = pIndices[idxA]!;
        const b = pIndices[idxB]!;
        const key = `${Math.min(a, b)}_${Math.max(a, b)}`;
        if (edges.has(key)) return;
        edges.add(key);

        const [cIdx] = physics.allocateConstraints(1);
        if (cIdx === undefined) return;

        const pA = physics.getParticle(a);
        const pB = physics.getParticle(b);
        const dist = Math.hypot(pA.pos[0]! - pB.pos[0]!, pA.pos[1]! - pB.pos[1]!);

        const color = physics.assignColor(a, b);
        physics.setConstraint(cIdx, a, b, -1, color, 0, dist, 0.0001, new Float32Array([0, 0]), 0.15);
        constraintIndices.push(cIdx);
    };

    // 2. Connect grid constraints (Horizontal, Vertical, Diagonals)
    for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
            const i = y * cols + x;
            if (x < cols - 1) addLink(i, i + 1);
            if (y < rows - 1) addLink(i, i + cols);
            if (x < cols - 1 && y < rows - 1) {
                addLink(i, i + cols + 1);
                addLink(i + 1, i + cols);
            }
        }
    }

    // 3. Construct mesh indices (Triangles)
    for (let y = 0; y < rows - 1; y++) {
        for (let x = 0; x < cols - 1; x++) {
            const i00 = y * cols + x;
            const i10 = y * cols + (x + 1);
            const i01 = (y + 1) * cols + x;
            const i11 = (y + 1) * cols + (x + 1);

            indices.push(i00, i10, i01);
            indices.push(i10, i11, i01);
        }
    }

    const ent: Entity = {
        id: Math.random().toString(36).substring(2, 9),
        name: 'procedural_coal_vein',
        pos: { x: startX + (cols * spacing) / 2, y: startY - (rows * spacing) / 2 },
        rotation: 0,
        scale: { x: 1, y: 1 },
        mesh: {
            vertices,
            indices,
            uvs,
            particleIndices,
            constraintIndices
        },
        editor_ui: { visible: true }
    };

    const raw = markRaw(ent);
    world.add(raw);
    return raw;
};
