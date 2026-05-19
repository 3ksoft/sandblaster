import type { Physics } from '@/physics/Physics';
import { extractMeshFromImageData } from '@/mesh/BrowserMeshExtractor';
import { MATERIAL_PRESETS, type MaterialName } from '@/core/materials';

export interface MeshHandle {
    pIndices: number[];
    cIndices: number[];
}

/**
 * Creates a triangulated grid mesh in physics world space.
 * cols/rows = number of cells; particles = (cols+1)×(rows+1).
 * Boundary edges get cType=0x100 (collidable), interior edges cType=0.
 */
export function createGridMesh(
    physics: Physics,
    cx: number, cy: number,
    cols: number, rows: number,
    cellSize: number,
    mass: number,
    friction: number,
    radius: number,
    compliance: number,
): MeshHandle {
    const pCols = cols + 1;
    const pRows = rows + 1;
    const pCount = pCols * pRows;

    const pIndices = physics.allocateParticles(pCount);

    for (let r = 0; r < pRows; r++) {
        for (let c = 0; c < pCols; c++) {
            const i = r * pCols + c;
            const x = cx + (c - cols / 2) * cellSize;
            const y = cy + (r - rows / 2) * cellSize;
            const pos = new Float32Array([x, y]);
            physics.setParticle(pIndices[i]!, pos, new Float32Array([x, y]), mass, friction, radius, 2, 0);
        }
    }

    // triangulate each cell into 2 triangles
    type Tri =[number, number, number];
    const tris: Tri[] =[];
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            const tl = r * pCols + c;
            const tr = tl + 1;
            const bl = tl + pCols;
            const br = bl + 1;
            
            // Use checkerboard "/\/\" instead of  "///"
            if ((r + c) % 2 === 0) {
                tris.push([tl, bl, br]);
                tris.push([tl, br, tr]);
            } else {
                tris.push([tl, bl, tr]);
                tris.push([tr, bl, br]);
            }
        }
    }

    const edgeCount = new Map<string, number>();
    for (const [a, b, c] of tris) {
        for (const [ra, rb] of [[a, b], [b, c], [c, a]] as [number, number][]) {
            const k = `${Math.min(ra, rb)}_${Math.max(ra, rb)}`;
            edgeCount.set(k, (edgeCount.get(k) ?? 0) + 1);
        }
    }

    const seen = new Set<string>();
    const cIndices: number[] = [];
    for (const [a, b, c] of tris) {
        for (const [ra, rb] of [[a, b], [b, c], [c, a]] as [number, number][]) {
            const k = `${Math.min(ra, rb)}_${Math.max(ra, rb)}`;
            if (seen.has(k)) continue;
            seen.add(k);

            const pa = pIndices[ra]!;
            const pb = pIndices[rb]!;
            const [cIdx] = physics.allocateConstraints(1);
            if (cIdx === undefined) continue;

            const pA = physics.getParticle(pa);
            const pB = physics.getParticle(pb);
            const dist = Math.hypot(
                pA.pos[0]! - pB.pos[0]!,
                pA.pos[1]! - pB.pos[1]!,
            );
            const color = physics.assignColor(pa, pb);
            const cType = edgeCount.get(k) === 1 ? 0x100 : 0;
            physics.setConstraint(cIdx, pa, pb, -1, color, cType, dist, compliance, new Float32Array([0, 0]), 0);
            cIndices.push(cIdx);
        }
    }

    return { pIndices, cIndices };
}

export interface BitmapMeshOptions {
    material?: MaterialName;
    scale?: number;
    cx?: number;
    cy?: number;
    rotation?: number;
}

/**
 * Runs extractMeshFromImageData and creates particles + constraints in physics.
 * Same pipeline as importMesh but without ECS/entities — returns raw indices.
 */
export async function createMeshFromBitmap(
    physics: Physics,
    imageData: ImageData,
    opts: BitmapMeshOptions = {},
): Promise<MeshHandle | null> {
    const data = extractMeshFromImageData(imageData);
    if (!data || !data.points.length) return null;

    const { points, triangles, width, height } = data;
    const preset = MATERIAL_PRESETS[opts.material ?? 'plastic'];
    const scale = opts.scale ?? 1.0;
    const BASE_SCALE = scale / 100;
    const cx = opts.cx ?? 0;
    const cy = opts.cy ?? 0;
    const cos = Math.cos(opts.rotation ?? 0);
    const sin = Math.sin(opts.rotation ?? 0);
    const pCount = points.length / 2;

    const pIndices = physics.allocateParticles(pCount);

    for (let i = 0; i < pCount; i++) {
        const px_raw = points[i * 2]!;
        const py_raw = points[i * 2 + 1]!;
        const lx = (px_raw - width / 2);
        const ly = -(py_raw - height / 2);
        const rx = lx * cos - ly * sin;
        const ry = lx * sin + ly * cos;
        const x = rx * BASE_SCALE + cx;
        const y = ry * BASE_SCALE + cy;
        const pos = new Float32Array([x, y]);
        physics.setParticle(pIndices[i]!, pos, new Float32Array([x, y]), preset.mass, preset.friction, preset.radius, preset.appearance, 0);
    }

    const triEdgeCount = new Map<string, number>();
    for (let i = 0; i < triangles.length; i += 3) {
        for (const [ra, rb] of [[triangles[i]!, triangles[i+1]!], [triangles[i+1]!, triangles[i+2]!], [triangles[i+2]!, triangles[i]!]] as [number,number][]) {
            const k = `${Math.min(ra, rb)}_${Math.max(ra, rb)}`;
            triEdgeCount.set(k, (triEdgeCount.get(k) ?? 0) + 1);
        }
    }

    const seen = new Set<string>();
    const cIndices: number[] = [];

    for (let i = 0; i < triangles.length; i += 3) {
        for (const [ra, rb] of [[triangles[i]!, triangles[i+1]!], [triangles[i+1]!, triangles[i+2]!], [triangles[i+2]!, triangles[i]!]] as [number,number][]) {
            const k = `${Math.min(ra, rb)}_${Math.max(ra, rb)}`;
            if (seen.has(k)) continue;
            seen.add(k);
            const pa = pIndices[ra]!;
            const pb = pIndices[rb]!;
            const [cIdx] = physics.allocateConstraints(1);
            if (cIdx === undefined) continue;
            const pA = physics.getParticle(pa);
            const pB = physics.getParticle(pb);
            const dist = Math.hypot(pA.pos[0]! - pB.pos[0]!, pA.pos[1]! - pB.pos[1]!);
            if (dist < preset.radius * 2) continue;  // skip degenerate
            const color = physics.assignColor(pa, pb);
            const cType = triEdgeCount.get(k) === 1 ? 0x100 : 0;
            physics.setConstraint(cIdx, pa, pb, -1, color, cType, dist, preset.compliance, new Float32Array([0,0]), preset.breakThreshold ?? 0);
            cIndices.push(cIdx);
        }
    }

    return { pIndices, cIndices };
}

export interface WorldStats {
    numParticles: number;
    cDistance: number;
    cBoundary: number;
    cBending: number;
    cAnchor: number;
    cInequality: number;
}

export function collectWorldStats(physics: Physics): WorldStats {
    let numParticles = 0, cDistance = 0, cBoundary = 0, cBending = 0, cAnchor = 0, cInequality = 0;

    for (let i = 0; i <= physics.state.highestParticleIdx; i++) {
        if (physics.getParticle(i).mass > 0) numParticles++;
    }

    for (let i = 0; i <= physics.state.highestConstraintIdx; i++) {
        const c = physics.getConstraint(i);
        if (c.idxA < 0) continue;
        const cType = c.cType_color & 0xFFFF;
        const base = cType & 0xFF;
        if (cType & 0x100) cBoundary++;
        else if (base === 0) cDistance++;
        else if (base === 1) cBending++;
        else if (base === 3) cAnchor++;
        else if (base === 4) cInequality++;
    }

    return { numParticles, cDistance, cBoundary, cBending, cAnchor, cInequality };
}

export interface MeshMetrics {
    comX: number;
    comY: number;
    maxSpeed: number;
    angVel: number;
}

export function collectMeshMetrics(physics: Physics, pIndices: number[]): MeshMetrics {
    const n = pIndices.length;
    let comX = 0, comY = 0;

    for (const idx of pIndices) {
        const p = physics.getParticle(idx);
        comX += p.pos[0]!;
        comY += p.pos[1]!;
    }
    comX /= n;
    comY /= n;

    let maxSpeed = 0, sumAngVel = 0;
    for (const idx of pIndices) {
        const p = physics.getParticle(idx);
        const vx = p.pos[0]! - p.prevPos[0]!;
        const vy = p.pos[1]! - p.prevPos[1]!;
        maxSpeed = Math.max(maxSpeed, Math.sqrt(vx * vx + vy * vy));

        const rx = p.pos[0]! - comX;
        const ry = p.pos[1]! - comY;
        const rSq = rx * rx + ry * ry;
        if (rSq > 1e-6) sumAngVel += (rx * vy - ry * vx) / rSq;
    }

    return { comX, comY, maxSpeed, angVel: sumAngVel / n };
}
