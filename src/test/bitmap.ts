/**
 * Synthetic bitmap generators for mesh extractor testing.
 * All bitmaps use transparent (a=0) for background and opaque for object,
 * so the extractor treats them correctly without needing chroma key.
 */

function makeCanvas(w: number, h: number): OffscreenCanvas {
    return new OffscreenCanvas(w, h);
}

function pixels(w: number, h: number, fill: (x: number, y: number) => boolean): ImageData {
    const canvas = makeCanvas(w, h);
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(w, h);
    const d = img.data;
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const idx = (y * w + x) * 4;
            if (fill(x, y)) {
                d[idx] = 30; d[idx + 1] = 100; d[idx + 2] = 200; d[idx + 3] = 255;
            } else {
                d[idx + 3] = 0;
            }
        }
    }
    return img;
}

/** Filled circle centered in the bitmap. */
export function circleBitmap(w = 128, h = 128): ImageData {
    const cx = w / 2, cy = h / 2;
    const r = Math.min(w, h) / 2 - 4;
    return pixels(w, h, (x, y) => (x - cx) ** 2 + (y - cy) ** 2 < r ** 2);
}

/** Filled rectangle with a given margin. */
export function rectBitmap(w = 128, h = 96, margin = 8): ImageData {
    return pixels(w, h, (x, y) => x >= margin && x < w - margin && y >= margin && y < h - margin);
}

/** L-shape (bottom-left and bottom-right squares removed). Asymmetric. */
export function lShapeBitmap(w = 128, h = 128): ImageData {
    const m = 8;
    const half = Math.floor(w / 2);
    return pixels(w, h, (x, y) => {
        if (x < m || x >= w - m || y < m || y >= h - m) return false;
        // remove top-right quadrant
        if (x > half && y < half) return false;
        return true;
    });
}

/** Ring (donut) — tests mesh generation with holes. */
export function ringBitmap(w = 128, h = 128): ImageData {
    const cx = w / 2, cy = h / 2;
    const rOuter = Math.min(w, h) / 2 - 4;
    const rInner = rOuter * 0.5;
    return pixels(w, h, (x, y) => {
        const d2 = (x - cx) ** 2 + (y - cy) ** 2;
        return d2 < rOuter ** 2 && d2 > rInner ** 2;
    });
}

/** T-shape — symmetric horizontally, tests vertical asymmetry. */
export function tShapeBitmap(w = 128, h = 128): ImageData {
    const m = 8;
    const stemW = Math.floor(w * 0.3);
    const stemX = Math.floor((w - stemW) / 2);
    const capH = Math.floor(h * 0.35);
    return pixels(w, h, (x, y) => {
        if (x < m || x >= w - m || y < m || y >= h - m) return false;
        if (y < m + capH) return true;            // horizontal bar
        return x >= stemX && x < stemX + stemW;   // vertical stem
    });
}

/** Two separate blobs — tests that only the largest contour is used. */
export function twoBlobsBitmap(w = 200, h = 100): ImageData {
    return pixels(w, h, (x, y) => {
        const inLeft = (x - 35) ** 2 + (y - 50) ** 2 < 28 ** 2;
        const inRight = (x - 130) ** 2 + (y - 50) ** 2 < 45 ** 2;
        return inLeft || inRight;
    });
}
