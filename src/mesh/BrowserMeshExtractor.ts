import simplify from "simplify-js";
import { contours } from "d3-contour";
import { generateGridMeshWithHoles } from "./Mesh";
import { polygonArea, type Vec2 } from "./Polygon";

// --- KONFIGURACJA DLA NISKIEJ SZCZEGÓŁOWOŚCI (LEKKIE MESHE) ---
const CONFIG = {
    CHROMA_KEY: { r: 0, g: 255, b: 255 },
    COLOR_TOLERANCE: 80,
    // Znaczące uproszczenie krawędzi (im więcej, tym mniej punktów na obwodzie)
    SIMPLIFY_TOLERANCE: 4.5, 
    // Całkowite ignorowanie małych, nieznaczących skrawków
    MIN_AREA_THRESHOLD: 100, 
    // Znacząco większe trójkąty wewnątrz (było 10, teraz 35 - bardzo luźna siatka)
    H_TARGET: 35 
};

function colorDistance(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number) {
    return Math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2);
}

function processRing(points: number[][]): Vec2[] {
    const vecPoints = points.map(p => ({ x: p[0], y: p[1] }));
    return simplify(vecPoints, CONFIG.SIMPLIFY_TOLERANCE, true);
}

async function loadImageData(url: string): Promise<ImageData | null> {
    return new Promise((resolve) => {
        const img = new Image();
        // Remove crossOrigin for same-origin API requests to avoid strict CORS preflights on simple local setups
        img.onload = () => {
            const canvas = document.createElement("canvas");
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext("2d");
            if (!ctx) return resolve(null);
            ctx.drawImage(img, 0, 0);
            resolve(ctx.getImageData(0, 0, img.width, img.height));
        };
        img.onerror = (e) => {
            console.error(`[MeshExtractor] Failed to load image at: ${url}`, e);
            resolve(null);
        };
        img.src = url;
    });
}

export type MeshData = {
    points: number[];
    triangles: number[];
    width: number;
    height: number;
};

export function extractMeshFromImageData(imgData: ImageData, maskData?: ImageData | null): MeshData | null {
    const { width, height } = imgData;
    const data = imgData.data;
    const mData = maskData ? maskData.data : null;

    const gridValues = new Float32Array(width * height);

    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const idx = y * width + x;
            const rgbIdx = idx * 4;

            const r = data[rgbIdx]!;
            const g = data[rgbIdx + 1]!;
            const b = data[rgbIdx + 2]!;
            const a = data[rgbIdx + 3]!;

            if (a < 50) { gridValues[idx] = -1; continue; }

            const dist = colorDistance(r, g, b, CONFIG.CHROMA_KEY.r, CONFIG.CHROMA_KEY.g, CONFIG.CHROMA_KEY.b);
            if (dist < CONFIG.COLOR_TOLERANCE) {
                gridValues[idx] = -1;
            } else {
                const isHoleFromAi = mData ? mData[rgbIdx]! >= 128 : false;
                gridValues[idx] = isHoleFromAi ? -1 : 1;
            }
        }
    }

    const contourGenerator = contours().size([width, height]);
    const contourData = contourGenerator.contour(gridValues, 0);

    const outers: Vec2[][] = [];
    const holes: Vec2[][] = [];

    for (const polygon of contourData.coordinates) {
        if (polygon.length === 0) continue;
        const outerRing = processRing(polygon[0]!);
        if (Math.abs(polygonArea(outerRing)) > CONFIG.MIN_AREA_THRESHOLD) {
            outers.push(outerRing);
            for (let i = 1; i < polygon.length; i++) {
                const holeRing = processRing(polygon[i]!);
                if (Math.abs(polygonArea(holeRing)) > CONFIG.MIN_AREA_THRESHOLD) {
                    holes.push(holeRing);
                }
            }
        }
    }

    if (outers.length === 0) return null;

    outers.sort((a, b) => Math.abs(polygonArea(b)) - Math.abs(polygonArea(a)));
    const mesh = generateGridMeshWithHoles(outers[0]!, holes, CONFIG.H_TARGET);

    return {
        points: mesh.points.flatMap(p => [p.x, p.y]),
        triangles: mesh.indices,
        width,
        height,
    };
}

export async function extractMeshFromUrl(imageUrl: string, maskUrl?: string): Promise<MeshData | null> {
    const imgData = await loadImageData(imageUrl);
    if (!imgData) throw new Error("Failed to load base image: " + imageUrl);
    const maskData = maskUrl ? await loadImageData(maskUrl) : null;
    return extractMeshFromImageData(imgData, maskData);
}