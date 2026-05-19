import { world, type Entity } from './ecs';
import { Physics } from '../physics/Physics';
import { PhysicsUtils } from '../physics/PhysicsUtils';
import { markRaw } from 'vue';
import { BOUNDS } from './constants';
import type { Vec2, Sdf } from './types';

export const addObject = (physics: Physics, type: 'obstacle' | 'dynamic', shape: string, position: Vec2, customRadius?: number, appearance?: number): Entity | null => {
    const radius = customRadius ?? 0.5;
    
    if (type === 'dynamic' && PhysicsUtils.isAreaOccupied(physics, new Float32Array([position.x, position.y]), radius)) {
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

export const addSmoke = (pos: Vec2): Entity => {
    const id = Math.random().toString(36).substring(2, 9);
    const ent: Entity = {
        id, name: `smoke_${id}`,
        pos: { ...pos },
        rotation: 0,
        scale: { x: 1, y: 1 },
        smokeGenerator: { density: 8.0, radius: 1.5, color: { x: 0.5, y: 0.5 }, mode: 'emitter' },
        editor_ui: { visible: true }
    };
    const raw = markRaw(ent);
    world.add(raw);
    return raw;
};