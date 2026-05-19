import { world, type Entity } from './ecs';
import { markRaw } from 'vue';

export const listLevels = async (): Promise<string[]> => {
    const res = await fetch('/api/levels');
    if (!res.ok) return [];
    return res.json();
};

export const saveLevel = async (name: string, _physics: any): Promise<void> => {
    const serializableEntities = world.entities.map(ent => {
        const { physicsParticle, physicsConstraint, mesh, ...rest } = ent;

        // Strip GPU allocations from constraint, keep game-meaningful fields
        const constraintOut = physicsConstraint ? {
            type: physicsConstraint.type,
            targetA: physicsConstraint.targetA,
            targetB: physicsConstraint.targetB,
            targetC: physicsConstraint.targetC,
            restValue: physicsConstraint.restValue,
            compliance: physicsConstraint.compliance,
            unbreakable: physicsConstraint.unbreakable,
            durability: physicsConstraint.durability,
        } : undefined;

        const meshOut = mesh ? {
            vertices: Array.from(mesh.vertices),
            indices: Array.from(mesh.indices),
            uvs: Array.from(mesh.uvs),
            textureUrl: mesh.textureUrl,
        } : undefined;

        return {
            ...rest,
            ...(constraintOut ? { physicsConstraint: constraintOut } : {}),
            ...(meshOut ? { mesh: meshOut } : {}),
        };
    });

    const payload = { name, data: { entities: serializableEntities } };

    await fetch('/api/levels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
};

export const loadLevel = async (name: string) => {
    const res = await fetch(`/api/levels?name=${name}`);
    if (!res.ok) return;
    const { entities } = await res.json();

    const current = [...world.entities];
    for (const ent of current) world.remove(ent);

    let meshSkipped = 0;
    for (const entData of entities) {
        const ent: Entity = { ...entData };

        if (entData.physicsConstraint) {
            ent.physicsConstraint = {
                ...entData.physicsConstraint,
                index: -1,
                isSynced: false,
                isDirty: true,
            };
        }

        if (entData.mesh) {
            // Mesh entities saved without their GPU allocations. Re-importing
            // (so they get particles/constraints again) needs the importMesh
            // pipeline; for now mesh entities load as visual-only.
            ent.mesh = {
                vertices: entData.mesh.vertices,
                indices: entData.mesh.indices,
                uvs: entData.mesh.uvs,
                textureUrl: entData.mesh.textureUrl,
                particleIndices: [],
                constraintIndices: [],
            };
            meshSkipped++;
        }

        world.add(markRaw(ent));
    }

    if (meshSkipped > 0) {
        console.warn(`[LevelSystem] Loaded ${meshSkipped} mesh entities without physics (re-import needed to restore simulation).`);
    }
};
