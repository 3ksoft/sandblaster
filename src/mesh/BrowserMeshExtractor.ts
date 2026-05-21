import simplify from "simplify-js";
import { contours } from "d3-contour";
import { generateGridMeshWithHoles } from "./Mesh";
import { polygonArea, type Vec2 } from "./Polygon";
import { reactive } from "vue";
import { defaultParamValues } from "../core/SimParams";

const defaults = defaultParamValues();

// --- KONFIGURACJA DLA NISKIEJ SZCZEGÓŁOWOŚCI (LEKKIE MESHE) ---
export const TERRAIN_CONFIG = reactive({
    CHROMA_KEY: { r: 0, g: 255, b: 255 },
    COLOR_TOLERANCE: 80,
    // Znaczące uproszczenie krawędzi (im więcej, tym mniej punktów na obwodzie)
    SIMPLIFY_TOLERANCE: defaults.SIMPLIFY_TOLERANCE,
    // Całkowite ignorowanie małych, nieznaczących skrawków
    MIN_AREA_THRESHOLD: defaults.MIN_AREA_THRESHOLD,
    // Znacząco większe trójkąty wewnątrz (było 10, teraz 35 - bardzo luźna siatka)
    H_TARGET: defaults.H_TARGET,
    // Max wymiar bitmapy przekazywanej do d3-contour. Wszystko powyżej downsamplowane
    // nearest-neighbor — kontur i tak operuje na grubszej skali niż piksel.
    CONTOUR_MAX_DIM: 1024
});

function processRing(points: number[][]): Vec2[] {
    const vecPoints = points.map(p => ({ x: p[0], y: p[1] }));
    return simplify(vecPoints, TERRAIN_CONFIG.SIMPLIFY_TOLERANCE, false);
}

function downsampleImageData(img: ImageData, scale: number): ImageData {
    const sw = Math.max(1, Math.floor(img.width * scale));
    const sh = Math.max(1, Math.floor(img.height * scale));
    const src = img.data;
    const out = new Uint8ClampedArray(sw * sh * 4);
    const xStep = img.width / sw;
    const yStep = img.height / sh;
    for (let y = 0; y < sh; y++) {
        const sy = Math.floor(y * yStep);
        const srcRow = sy * img.width;
        const dstRow = y * sw;
        for (let x = 0; x < sw; x++) {
            const sx = Math.floor(x * xStep);
            const si = (srcRow + sx) * 4;
            const di = (dstRow + x) * 4;
            out[di]     = src[si]!;
            out[di + 1] = src[si + 1]!;
            out[di + 2] = src[si + 2]!;
            out[di + 3] = src[si + 3]!;
        }
    }
    return new ImageData(out, sw, sh);
}

async function loadImageData(url: string): Promise<ImageData | null> {
    return new Promise((resolve) => {
        const img = new Image();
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
    let img = imgData;
    let mask = maskData ?? null;

    // Cap the contouring resolution — d3-contour scans every cell and simplify-js
    // gets the raw zigzag ring, both are dominant in profiling. Mask gets the same
    // treatment so the per-pixel "isHoleFromAi" test stays aligned.
    const maxDim = Math.max(img.width, img.height);
    const targetMax = TERRAIN_CONFIG.CONTOUR_MAX_DIM;
    let scale = 1.0;
    if (maxDim > targetMax) {
        scale = targetMax / maxDim;
        img = downsampleImageData(img, scale);
        if (mask) mask = downsampleImageData(mask, scale);
    }

    const { width, height } = img;
    const data = img.data;
    const mData = mask ? mask.data : null;

    const ck = TERRAIN_CONFIG.CHROMA_KEY;
    const ckR = ck.r, ckG = ck.g, ckB = ck.b;
    const tolSq = TERRAIN_CONFIG.COLOR_TOLERANCE * TERRAIN_CONFIG.COLOR_TOLERANCE;
    const gridValues = new Float32Array(width * height);

    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const idx = y * width + x;
            const rgbIdx = idx * 4;

            const a = data[rgbIdx + 3]!;
            if (a < 50) { gridValues[idx] = -1; continue; }

            const dr = data[rgbIdx]! - ckR;
            const dg = data[rgbIdx + 1]! - ckG;
            const db = data[rgbIdx + 2]! - ckB;
            const distSq = dr * dr + dg * dg + db * db;
            if (distSq < tolSq) {
                gridValues[idx] = -1;
            } else {
                const isHoleFromAi = mData ? mData[rgbIdx]! >= 128 : false;
                gridValues[idx] = isHoleFromAi ? -1 : 1;
            }
        }
    }

    const contourGenerator = contours().size([width, height]);
    const contourData = contourGenerator.contour(Array.from(gridValues), 0);

    type RingWithArea = { ring: Vec2[]; absArea: number };
    const outers: RingWithArea[] = [];
    const holes: RingWithArea[] = [];

    for (const polygon of contourData.coordinates) {
        if (polygon.length === 0) continue;
        const outerRing = processRing(polygon[0]!);
        const outerAbsArea = Math.abs(polygonArea(outerRing));
        if (outerAbsArea > TERRAIN_CONFIG.MIN_AREA_THRESHOLD) {
            outers.push({ ring: outerRing, absArea: outerAbsArea });
            for (let i = 1; i < polygon.length; i++) {
                const holeRing = processRing(polygon[i]!);
                const holeAbsArea = Math.abs(polygonArea(holeRing));
                if (holeAbsArea > TERRAIN_CONFIG.MIN_AREA_THRESHOLD) {
                    holes.push({ ring: holeRing, absArea: holeAbsArea });
                }
            }
        }
    }

    if (outers.length === 0) return null;

    outers.sort((a, b) => b.absArea - a.absArea);
    // H_TARGET is in canvas-pixel units; after downsample we need to shrink it
    // proportionally to keep grid spacing constant in world units.
    const effectiveSpacing = TERRAIN_CONFIG.H_TARGET * scale;
    const mesh = generateGridMeshWithHoles(outers[0]!.ring, holes.map(h => h.ring), effectiveSpacing);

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