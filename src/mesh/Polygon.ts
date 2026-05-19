import earcut from "earcut";

export interface Vec2 {
	x: number;
	y: number;
}

const EPSILON = 1e-6;

export const polygonArea = (points: Vec2[]): number => {
	let area = 0;
	for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
		const p0 = points[j];
		const p1 = points[i];
		area += p0.x * p1.y - p1.x * p0.y;
	}
	return area / 2;
};

export const logTriangleAreas = (
	label: string,
	points: Vec2[],
	indices: number[],
) => {
	if (indices.length === 0) {
		console.log(`[${label}] No triangles to analyze.`);
		return;
	}
	const areas: number[] = [];
	for (let i = 0; i < indices.length; i += 3) {
		const p1 = points[indices[i]];
		const p2 = points[indices[i + 1]];
		const p3 = points[indices[i + 2]];
		if (p1 && p2 && p3) {
			areas.push(Math.abs(polygonArea([p1, p2, p3])));
		}
	}
	areas.sort((a, b) => a - b);
	console.log(
		`[${label}] Triangle Areas (count: ${areas.length}, min: ${areas[0].toFixed(
			4,
		)}, max: ${areas[areas.length - 1].toFixed(4)}):`,
		areas.map((a) => a.toFixed(4)),
	);
};

export const validateMeshWinding = (
	points: Vec2[],
	indices: number[],
	label: string = "Mesh",
): boolean => {
	const invalidTriangles: { index: number; area: number }[] = [];
	for (let i = 0; i < indices.length; i += 3) {
		const p1 = points[indices[i]];
		const p2 = points[indices[i + 1]];
		const p3 = points[indices[i + 2]];
		if (!p1 || !p2 || !p3) {
			invalidTriangles.push({ index: i / 3, area: 0 });
			continue;
		}
		const area = polygonArea([p1, p2, p3]);
		// Use a small epsilon to avoid floating point issues with zero area triangles
		if (area <= 1e-9) {
			invalidTriangles.push({ index: i / 3, area });
		}
	}

	if (invalidTriangles.length > 0) {
		console.warn(
			`[${label} Winding Validation] Found ${
				invalidTriangles.length
			} triangles with incorrect winding order or zero area.`,
			invalidTriangles.map(
				(t) => `index: ${t.index}, area: ${t.area.toFixed(6)}`,
			),
		);
		return false;
	}

	return true;
};

export const isPointInPolygon = (point: Vec2, polygon: Vec2[]): boolean => {
	let isInside = false;
	for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
		const pi = polygon[i];
		const pj = polygon[j];

		const intersect =
			pi.y > point.y !== pj.y > point.y &&
			point.x < ((pj.x - pi.x) * (point.y - pi.y)) / (pj.y - pi.y) + pi.x;

		if (intersect) {
			isInside = !isInside;
		}
	}
	return isInside;
};

export const computeCentroid = (points: Vec2[]): Vec2 => {
	let accumulatedArea = 0;
	let centerX = 0;
	let centerY = 0;

	for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
		const p0 = points[j];
		const p1 = points[i];
		const cross = p0.x * p1.y - p1.x * p0.y;
		accumulatedArea += cross;
		centerX += (p0.x + p1.x) * cross;
		centerY += (p0.y + p1.y) * cross;
	}

	accumulatedArea *= 0.5;
	if (Math.abs(accumulatedArea) < EPSILON) {
		const avgX = points.reduce((sum, p) => sum + p.x, 0) / points.length;
		const avgY = points.reduce((sum, p) => sum + p.y, 0) / points.length;
		return { x: avgX, y: avgY };
	}

	const factor = 1 / (6 * accumulatedArea);
	return {
		x: centerX * factor,
		y: centerY * factor,
	};
};

export const orientPolygon = (points: Vec2[]): Vec2[] => {
	if (points.length < 3) {
		return [...points];
	}
	return polygonArea(points) < 0 ? [...points].reverse() : [...points];
};

export const triangulatePolygon = (points: Vec2[]): number[] => {
	if (points.length < 3) {
		return [];
	}
	const flattened = points.flatMap((p) => [p.x, p.y]);
	return earcut(flattened);
};

export interface PolygonMesh {
	points: Vec2[];
	centroid: Vec2;
	indices: number[];
}

export const buildPolygonMesh = (points: Vec2[]): PolygonMesh => {
	if (points.length < 3) {
		return {
			points,
			centroid: { x: 0, y: 0 },
			indices: [],
		};
	}

	const oriented = orientPolygon(points);
	const centroid = computeCentroid(oriented);
	const indices = triangulatePolygon(oriented);

	return {
		points: oriented,
		centroid,
		indices,
	};
};

export interface MeshData {
	points: Vec2[];
	indices: number[];
}
