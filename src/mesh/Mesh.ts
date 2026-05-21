import { Delaunay } from "d3-delaunay";
import {
	isPointInPolygon,
	polygonArea,
	type Vec2,
	validateMeshWinding,
} from "./Polygon";

function distToSegmentSquared(p: Vec2, a: Vec2, b: Vec2): number {
	const dx = b.x - a.x, dy = b.y - a.y;
	const len2 = dx * dx + dy * dy;
	if (len2 < 1e-10) {
		const ex = p.x - a.x, ey = p.y - a.y;
		return ex * ex + ey * ey;
	}
	const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
	const ex = p.x - a.x - t * dx;
	const ey = p.y - a.y - t * dy;
	return ex * ex + ey * ey;
}

function subdivideRing(ring: Vec2[], hTarget: number): Vec2[] {
	const out: Vec2[] = [];
	const n = ring.length;
	for (let i = 0; i < n; i++) {
		const p0 = ring[i];
		const p1 = ring[(i + 1) % n];
		if(!p0 || !p1) { continue; }
		const dx = p1.x - p0.x;
		const dy = p1.y - p0.y;
		const len = Math.hypot(dx, dy);
		const segs = Math.max(1, Math.ceil(len / hTarget));
		for (let k = 0; k < segs; k++) {
			const t = k / segs;
			out.push({ x: p0.x + dx * t, y: p0.y + dy * t });
		}
	}
	return out;
}

interface Mesh {
	points: Vec2[];
	indices: number[];
}

export function generateGridMeshWithHoles(
	outerPolygon: Vec2[],
	holes: Vec2[][],
	spacing: number,
): Mesh {
	// 1. Subdivide all boundaries, tracking each ring separately for segment queries
	const outerSubdiv = subdivideRing(outerPolygon, spacing);
	const holeSubdivs = holes.map(h => subdivideRing(h, spacing));
	const boundaryPoints = [...outerSubdiv, ...holeSubdivs.flat()];

	// Build closed boundary segments from each subdivided ring
	const boundarySegments: [Vec2, Vec2][] = [];
	const addRingSegments = (ring: Vec2[]) => {
		for (let i = 0; i < ring.length; i++) {
			boundarySegments.push([ring[i]!, ring[(i + 1) % ring.length]!]);
		}
	};
	addRingSegments(outerSubdiv);
	for (const hs of holeSubdivs) addRingSegments(hs);

	// 2. Generate grid points
	let minX = Infinity,
		maxX = -Infinity,
		minY = Infinity,
		maxY = -Infinity;
	for (const p of outerPolygon) {
		minX = Math.min(minX, p.x);
		maxX = Math.max(maxX, p.x);
		minY = Math.min(minY, p.y);
		maxY = Math.max(maxY, p.y);
	}

	const minBoundaryDist = spacing * 0.5;
	const minBoundaryDistSq = minBoundaryDist * minBoundaryDist;

	// 3. Build Spatial Hash Grid for boundary segments to avoid O(M) checks
	const cellSize = spacing * 2.0;
	const spatialGrid = new Map<number, [Vec2, Vec2][]>();
	const getBucketKey = (x: number, y: number) => {
		const cx = Math.floor(x / cellSize);
		const cy = Math.floor(y / cellSize);
		// Pack signed 16-bit cell coords into a 32-bit int; covers ranges that
		// dwarf any realistic terrain canvas at our spacings.
		return ((cx & 0xFFFF) << 16) | (cy & 0xFFFF);
	};

	for (const seg of boundarySegments) {
		const [a, b] = seg;
		const sMinX = Math.min(a.x, b.x) - minBoundaryDist;
		const sMaxX = Math.max(a.x, b.x) + minBoundaryDist;
		const sMinY = Math.min(a.y, b.y) - minBoundaryDist;
		const sMaxY = Math.max(a.y, b.y) + minBoundaryDist;

		const startCellX = Math.floor(sMinX / cellSize);
		const endCellX = Math.floor(sMaxX / cellSize);
		const startCellY = Math.floor(sMinY / cellSize);
		const endCellY = Math.floor(sMaxY / cellSize);

		for (let cx = startCellX; cx <= endCellX; cx++) {
			for (let cy = startCellY; cy <= endCellY; cy++) {
				const key = ((cx & 0xFFFF) << 16) | (cy & 0xFFFF);
				let bucket = spatialGrid.get(key);
				if (!bucket) {
					bucket = [];
					spatialGrid.set(key, bucket);
				}
				bucket.push(seg);
			}
		}
	}

	// 4. Build AABB bounding boxes for holes to avoid expensive point-in-polygon tests
	const holeBounds = holes.map(h => {
		let hMinX = Infinity, hMaxX = -Infinity, hMinY = Infinity, hMaxY = -Infinity;
		for (const p of h) {
			hMinX = Math.min(hMinX, p.x);
			hMaxX = Math.max(hMaxX, p.x);
			hMinY = Math.min(hMinY, p.y);
			hMaxY = Math.max(hMaxY, p.y);
		}
		return { minX: hMinX, maxX: hMaxX, minY: hMinY, maxY: hMaxY, points: h };
	});

	// AABB for outer polygon — used as a quick reject before the O(N) ray-cast.
	const outerBounds = { minX, maxX, minY, maxY };

	const interiorPoints: Vec2[] = [];
    let row = 0;
    for (let y = minY + spacing / 2; y < maxY; y += spacing) {
        let col = 0;
        for (let x = minX + spacing / 2; x < maxX; x += spacing) {
            // Break delauney regularity
            const offset = ((row + col) % 2 === 0) ? spacing * 0.01 : -spacing * 0.01;
            const point = { x: x + offset, y: y + offset };

            // Spatial lookup for boundary segments
            const key = getBucketKey(point.x, point.y);
            const nearSegments = spatialGrid.get(key);

            if (point.x < outerBounds.minX || point.x > outerBounds.maxX ||
                point.y < outerBounds.minY || point.y > outerBounds.maxY) {
                col++;
                continue;
            }

            // Fast-fail hole containment using bounding boxes
            let isInsideAnyHole = false;
            for (const hb of holeBounds) {
                if (point.x < hb.minX || point.x > hb.maxX || point.y < hb.minY || point.y > hb.maxY) continue;
                if (isPointInPolygon(point, hb.points)) { isInsideAnyHole = true; break; }
            }
            if (isInsideAnyHole) { col++; continue; }

            if (!isPointInPolygon(point, outerPolygon)) { col++; continue; }

            let tooCloseToBoundary = false;
            if (nearSegments) {
                for (let s = 0; s < nearSegments.length; s++) {
                    const seg = nearSegments[s]!;
                    if (distToSegmentSquared(point, seg[0], seg[1]) < minBoundaryDistSq) {
                        tooCloseToBoundary = true;
                        break;
                    }
                }
            }
            if (!tooCloseToBoundary) interiorPoints.push(point);
            col++;
        }
        row++;
    }

	const allPoints = [...boundaryPoints, ...interiorPoints];
	if (allPoints.length < 3) {
		return { points: [], indices: [] };
	}
	const flatPoints: [number, number][] = allPoints.map((p) => [p.x, p.y]);

	// 5. Delaunay triangulation
	const delaunay = Delaunay.from(flatPoints, p => p[0], p => p[1]);

	const finalIndices: number[] = [];
	const finalPoints: Vec2[] = [];
	const pointIndexMap = new Map<number, number>();

	// 6. Filter triangles
	for (let i = 0; i < delaunay.triangles.length; i += 3) {
		const i1_orig = delaunay.triangles[i]!;
		const i2_orig = delaunay.triangles[i + 1]!;
		const i3_orig = delaunay.triangles[i + 2]!;

		const p1 = allPoints[i1_orig]!;
		const p2 = allPoints[i2_orig]!;
		const p3 = allPoints[i3_orig]!;

		const maxEdgeSq = (spacing * 2.5) * (spacing * 2.5);
		const dx12 = p1.x - p2.x, dy12 = p1.y - p2.y;
		const dx23 = p2.x - p3.x, dy23 = p2.y - p3.y;
		const dx31 = p3.x - p1.x, dy31 = p3.y - p1.y;
		if (dx12 * dx12 + dy12 * dy12 > maxEdgeSq ||
			dx23 * dx23 + dy23 * dy23 > maxEdgeSq ||
			dx31 * dx31 + dy31 * dy31 > maxEdgeSq) {
			continue;
		}

		const centroid = {
			x: (p1.x + p2.x + p3.x) / 3,
			y: (p1.y + p2.y + p3.y) / 3,
		};

		if (
			isPointInPolygon(centroid, outerPolygon) &&
			!holes.some((hole) => isPointInPolygon(centroid, hole))
		) {
			const getMappedIndex = (originalIndex: number): number => {
				let mappedIndex = pointIndexMap.get(originalIndex);
				if (mappedIndex === undefined) {
					mappedIndex = finalPoints.length;
					pointIndexMap.set(originalIndex, mappedIndex);
					finalPoints.push(allPoints[originalIndex]!);
				}
				return mappedIndex;
			};

			const i1 = getMappedIndex(i1_orig);
			const i2 = getMappedIndex(i2_orig);
			const i3 = getMappedIndex(i3_orig);

			const v1 = finalPoints[i1]!;
			const v2 = finalPoints[i2]!;
			const v3 = finalPoints[i3]!;

			const signedArea =
				(v2.x - v1.x) * (v3.y - v1.y) - (v3.x - v1.x) * (v2.y - v1.y);

			if (Math.abs(signedArea) < 1e-4) {
				continue;
			}

			if (signedArea > 0) {
				finalIndices.push(i1, i2, i3);
			} else {
				finalIndices.push(i1, i3, i2);
			}
		}
	}

	validateMeshWinding(finalPoints, finalIndices, "GridMesh");

	return { points: finalPoints, indices: finalIndices };
}

export function createGridMeshFromPolygons(
	polygons: Vec2[][],
	hTarget: number,
): Mesh {
	if (polygons.length === 0) {
		return { points: [], indices: [] };
	}

	const outerPaths: Vec2[][] = [];
	const allHoles: Vec2[][] = [];

	for (const poly of polygons) {
		if (poly.length < 3) continue;
		if (polygonArea(poly) > 0) {
			outerPaths.push(poly);
		} else {
			allHoles.push(poly);
		}
	}

	if (outerPaths.length === 0) {
		return { points: [], indices: [] };
	}

	const finalMeshes: Mesh[] = [];

	for (const outer of outerPaths) {
		const containedHoles = allHoles.filter((hole) =>
			hole[0] !== undefined && isPointInPolygon(hole[0], outer),
		);
		const mesh = generateGridMeshWithHoles(outer, containedHoles, hTarget);
		finalMeshes.push(mesh);
	}

	// Combine meshes
	const combinedPoints: Vec2[] = [];
	const combinedIndices: number[] = [];
	let vertexOffset = 0;

	for (const mesh of finalMeshes) {
		if (mesh.points.length === 0) continue;
		combinedPoints.push(...mesh.points);
		for (const index of mesh.indices) {
			combinedIndices.push(index + vertexOffset);
		}
		vertexOffset += mesh.points.length;
	}

	return { points: combinedPoints, indices: combinedIndices };
}
