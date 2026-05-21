import { world, type Entity } from './ecs';
import type { EditorEngine } from './EditorEngine';
import { markRaw } from 'vue';
import { extractMeshFromUrl, extractMeshFromImageData } from '../mesh/BrowserMeshExtractor';
import type { Vec2 } from './types';
import { MATERIAL_PRESETS, type MaterialName } from './materials';

// Suffixes the asset pipeline appends to mask filenames (`name_metal.png` etc.)
const KNOWN_MATERIALS = ['metal', 'plastic', 'glass', 'wood', 'rubber', 'food', 'flesh'];

export async function importMesh(engine: EditorEngine, assetName: string, position: Vec2, rotation: number = 0, scale: number = 1.0, material: MaterialName = 'plastic') {
    const dotIdx = assetName.lastIndexOf('.');
    const ext = dotIdx !== -1 ? assetName.slice(dotIdx) : '';
    const nameOnly = dotIdx !== -1 ? assetName.slice(0, dotIdx) : assetName;

    const parts = nameOnly.split('_');
    const lastPart = parts[parts.length - 1];
    
    let baseNameOnly = nameOnly;
    let maskUrl: string | undefined = undefined;

    if (parts.length > 1 && lastPart && KNOWN_MATERIALS.includes(lastPart)) {
        baseNameOnly = parts.slice(0, -1).join('_');
        maskUrl = `/api/assets/image?name=${assetName}`;
    }

    const baseName = baseNameOnly + ext;
    const imageUrl = `/api/assets/image?name=${baseName}`;
    
    const data = await extractMeshFromUrl(imageUrl, maskUrl).catch(e => {
        console.error("[Import] extractMeshFromUrl failed:", e);
        return null;
    });
    
    if (!data || !data.points || data.points.length === 0) {
        console.error(`[Import] Could not generate mesh for ${assetName}`);
        return;
    }

    const rawPoints: number[] = data.points;
    const triangles: number[] = data.triangles;
    const width = data.width || 100;
    const height = data.height || 100;

    const pCount = rawPoints.length / 2;
    const pIndices = engine.physics.allocateParticles(pCount);
    const allocatedCount = pIndices.length;
    if (allocatedCount < pCount) {
        console.warn(`[Import] Capped particle allocation at ${allocatedCount} (requested ${pCount}). Consider increasing MAX_PARTICLES.`);
    }
    const preset = MATERIAL_PRESETS[material];

    const uvs = new Float32Array(allocatedCount * 2);
    const BASE_SCALE = 1 / 100 * scale;

    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);

    for(let i = 0; i < allocatedCount; i++) {
        const px_raw = rawPoints[i*2]!;
        const py_raw = rawPoints[i*2+1]!;

        uvs[i*2] = px_raw / width;
        uvs[i*2+1] = py_raw / height;

        const lx = (px_raw - width/2);
        const ly = -(py_raw - height/2);

        const rx = lx * cos - ly * sin;
        const ry = lx * sin + ly * cos;

        const px = rx * BASE_SCALE + position.x;
        const py = ry * BASE_SCALE + position.y;

        engine.physics.setParticle(
            pIndices[i]!,
            new Float32Array([px, py]),
            new Float32Array([px, py]),
            preset.mass, preset.friction, preset.radius, preset.appearance, 0
        );
    }

    const triEdgeCount = new Map<string, number>();
    for (let i = 0; i < triangles.length; i += 3) {
        const t0 = triangles[i]!;
        const t1 = triangles[i+1]!;
        const t2 = triangles[i+2]!;
        if (t0 >= allocatedCount || t1 >= allocatedCount || t2 >= allocatedCount) continue;
        for (const [ra, rb] of [
            [t0, t1],
            [t1, t2],
            [t2, t0],
        ] as [number, number][]) {
            const k = `${Math.min(ra, rb)}_${Math.max(ra, rb)}`;
            triEdgeCount.set(k, (triEdgeCount.get(k) ?? 0) + 1);
        }
    }

    const edges = new Set<string>();
    const cIndices: number[] = [];

    const addConstraint = (idxA: number, idxB: number) => {
        if (idxA >= allocatedCount || idxB >= allocatedCount) return;
        const a = pIndices[idxA]!;
        const b = pIndices[idxB]!;
        const key = Math.min(a, b) + "_" + Math.max(a, b);
        if (edges.has(key)) return;
        edges.add(key);

        const [cIdx] = engine.physics.allocateConstraints(1);
        if (cIdx === undefined) return;

        const pA = engine.physics.getParticle(a);
        const pB = engine.physics.getParticle(b);
        const dist = Math.hypot(
            pA.pos[0]! - pB.pos[0]!,
            pA.pos[1]! - pB.pos[1]!
        );

        const color = engine.physics.assignColor(a, b);
        const rawKey = `${Math.min(idxA, idxB)}_${Math.max(idxA, idxB)}`;
        const cType = triEdgeCount.get(rawKey) === 1 ? 0x100 : 0;
        engine.physics.setConstraint(cIdx, a, b, -1, color, cType, dist, preset.compliance, new Float32Array([0,0]), preset.breakThreshold ?? 0);
        cIndices.push(cIdx);
    };

    for(let i = 0; i < triangles.length; i += 3) {
        addConstraint(triangles[i]!, triangles[i+1]!);
        addConstraint(triangles[i+1]!, triangles[i+2]!);
        addConstraint(triangles[i+2]!, triangles[i]!);
    }

    // Filter out indices that reference discarded truncated vertices
    const validTriangles = triangles.filter((_, idx) => {
        const triIdx = Math.floor(idx / 3) * 3;
        return triangles[triIdx]! < allocatedCount && 
               triangles[triIdx+1]! < allocatedCount && 
               triangles[triIdx+2]! < allocatedCount;
    });

    const ent: Entity = markRaw({
        id: Math.random().toString(36).substring(2, 9),
        name: `Mesh_${assetName}`,
        pos: { ...position },
        rotation: rotation,
        scale: { x: scale, y: scale },
        mesh: {
            vertices: Array.from(rawPoints).slice(0, allocatedCount * 2),
            indices: validTriangles,
            uvs: Array.from(uvs),
            textureUrl: `/api/assets/image?name=${baseName}`,
            particleIndices: pIndices,
            constraintIndices: cIndices
        },
        editor_ui: { visible: true }
    });

    world.add(ent);
}

async function imageToBlobUrl(imageData: ImageData): Promise<string> {
    const oc = new OffscreenCanvas(imageData.width, imageData.height);
    const ctx = oc.getContext('2d')!;
    ctx.putImageData(imageData, 0, 0);
    const blob = await oc.convertToBlob({ type: 'image/png' });
    return URL.createObjectURL(blob);
}

export async function importMeshFromImageData(
    engine: EditorEngine,
    imageData: ImageData,
    name: string,
    position: Vec2,
    rotation = 0,
    scale = 1.0,
    material: MaterialName = 'plastic',
) {
    const data = extractMeshFromImageData(imageData);
    if (!data || !data.points.length) {
        console.error(`[Import] extractMeshFromImageData produced no mesh for "${name}"`);
        return;
    }

    const textureUrl = await imageToBlobUrl(imageData);
    const rawPoints = data.points;
    const triangles = data.triangles;
    const { width, height } = data;
    const pCount = rawPoints.length / 2;
    const pIndices = engine.physics.allocateParticles(pCount);
    const allocatedCount = pIndices.length;
    if (allocatedCount < pCount) {
        console.warn(`[Import] Capped particle allocation at ${allocatedCount} (requested ${pCount}). Consider increasing MAX_PARTICLES.`);
    }
    const preset = MATERIAL_PRESETS[material];
    const uvs = new Float32Array(allocatedCount * 2);
    const BASE_SCALE = scale / 100;
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);

    for (let i = 0; i < allocatedCount; i++) {
        const px_raw = rawPoints[i * 2]!;
        const py_raw = rawPoints[i * 2 + 1]!;
        uvs[i * 2] = px_raw / width;
        uvs[i * 2 + 1] = py_raw / height;
        const lx = px_raw - width / 2;
        const ly = -(py_raw - height / 2);
        const px = (lx * cos - ly * sin) * BASE_SCALE + position.x;
        const py = (lx * sin + ly * cos) * BASE_SCALE + position.y;
        engine.physics.setParticle(pIndices[i]!, new Float32Array([px, py]), new Float32Array([px, py]), preset.mass, preset.friction, preset.radius, preset.appearance, 0);
    }

    const triEdgeCount = new Map<string, number>();
    for (let i = 0; i < triangles.length; i += 3) {
        const t0 = triangles[i]!;
        const t1 = triangles[i+1]!;
        const t2 = triangles[i+2]!;
        if (t0 >= allocatedCount || t1 >= allocatedCount || t2 >= allocatedCount) continue;
        for (const [ra, rb] of [[t0, t1], [t1, t2], [t2, t0]] as [number,number][]) {
            const k = `${Math.min(ra,rb)}_${Math.max(ra,rb)}`;
            triEdgeCount.set(k, (triEdgeCount.get(k) ?? 0) + 1);
        }
    }

    const edges = new Set<string>();
    const cIndices: number[] = [];
    for (let i = 0; i < triangles.length; i += 3) {
        const t0 = triangles[i]!;
        const t1 = triangles[i+1]!;
        const t2 = triangles[i+2]!;
        if (t0 >= allocatedCount || t1 >= allocatedCount || t2 >= allocatedCount) continue;
        for (const [idxA, idxB] of [[t0, t1], [t1, t2], [t2, t0]] as [number,number][]) {
            const a = pIndices[idxA]!;
            const b = pIndices[idxB]!;
            const key = `${Math.min(a,b)}_${Math.max(a,b)}`;
            if (edges.has(key)) continue;
            edges.add(key);
            const [cIdx] = engine.physics.allocateConstraints(1);
            if (cIdx === undefined) continue;
            const pA = engine.physics.getParticle(a);
            const pB = engine.physics.getParticle(b);
            const dist = Math.hypot(pA.pos[0]! - pB.pos[0]!, pA.pos[1]! - pB.pos[1]!);
            if (dist < preset.radius * 2) continue;  // skip degenerate
            const color = engine.physics.assignColor(a, b);
            const rawKey = `${Math.min(idxA,idxB)}_${Math.max(idxA,idxB)}`;
            const cType = triEdgeCount.get(rawKey) === 1 ? 0x100 : 0;
            engine.physics.setConstraint(cIdx, a, b, -1, color, cType, dist, preset.compliance, new Float32Array([0,0]), preset.breakThreshold ?? 0);
            cIndices.push(cIdx);
        }
    }

    const ent: Entity = markRaw({
        id: Math.random().toString(36).substring(2, 9),
        name: `Proc_${name}`,
        pos: { ...position },
        rotation,
        scale: { x: scale, y: scale },
        mesh: {
            vertices: Array.from(rawPoints).slice(0, allocatedCount * 2),
            indices: triangles.filter((_, idx) => {
                const triIdx = Math.floor(idx / 3) * 3;
                return triangles[triIdx]! < allocatedCount && 
                       triangles[triIdx+1]! < allocatedCount && 
                       triangles[triIdx+2]! < allocatedCount;
            }),
            uvs: Array.from(uvs),
            textureUrl,
            particleIndices: pIndices,
            constraintIndices: cIndices,
        },
        editor_ui: { visible: true },
    });

    world.add(ent);
    return ent;
}