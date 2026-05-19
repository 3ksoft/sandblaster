import { Delaunay } from "d3-delaunay";
import {
	isPointInPolygon,
	polygonArea,
	type Vec2,
	validateMeshWinding,
} from "./Polygon";

function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
	const dx = b.x - a.x, dy = b.y - a.y;
	const len2 = dx * dx + dy * dy;
	if (len2 < 1e-10) return Math.hypot(p.x - a.x, p.y - a.y);
	const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
	return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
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
	// Keep interior points at least spacing/2 from any boundary edge so they
	// don't land inside the solveEdgeCollisions radius at startup.
	const minBoundaryDist = spacing * 0.5;
	const interiorPoints: Vec2[] = [];
    let row = 0;
    for (let y = minY + spacing / 2; y < maxY; y += spacing) {
        let col = 0;
        for (let x = minX + spacing / 2; x < maxX; x += spacing) {
            // Break delauney regularity
            const offset = ((row + col) % 2 === 0) ? spacing * 0.01 : -spacing * 0.01;
            const point = { x: x + offset, y: y + offset };
            
            // 3. Filter grid points: inside outer, outside holes, away from all edges
            if (
                isPointInPolygon(point, outerPolygon) &&
                !holes.some((hole) => isPointInPolygon(point, hole)) &&
                boundarySegments.every(([a, b]) => distToSegment(point, a, b) >= minBoundaryDist)
            ) {
                interiorPoints.push(point);
            }
            col++;
        }
        row++;
    }

	const allPoints = [...boundaryPoints, ...interiorPoints];
	if (allPoints.length < 3) {
		return { points: [], indices: [] };
	}
	const flatPoints: [number, number][] = allPoints.map((p) => [p.x, p.y]);

	// 4. Delaunay triangulation
	const delaunay = Delaunay.from(flatPoints);

	const finalIndices: number[] = [];
	const finalPoints: Vec2[] = [];
	const pointIndexMap = new Map<number, number>();

	// 5. Filter triangles
	for (let i = 0; i < delaunay.triangles.length; i += 3) {
		const i1_orig = delaunay.triangles[i]!;
		const i2_orig = delaunay.triangles[i + 1]!;
		const i3_orig = delaunay.triangles[i + 2]!;

		const p1 = allPoints[i1_orig]!;
		const p2 = allPoints[i2_orig]!;
		const p3 = allPoints[i3_orig]!;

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