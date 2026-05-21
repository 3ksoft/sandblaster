export function generateTerrainSDF(imgData: ImageData, outW: number, outH: number): Float32Array {
    const solid = new Uint8Array(outW * outH);
    const wRatio = imgData.width / outW;
    const hRatio = imgData.height / outH;
    
    for (let y = 0; y < outH; y++) {
        for (let x = 0; x < outW; x++) {
            const sx = Math.floor(x * wRatio);
            const sy = Math.floor(y * hRatio);
            const i = (sy * imgData.width + sx) * 4;
            const isSolid = imgData.data[i + 3]! > 128; // black/solid pixels have alpha > 128
            solid[y * outW + x] = isSolid ? 1 : 0;
        }
    }

    const nearestX = new Float32Array(outW * outH).fill(-1);
    const nearestY = new Float32Array(outW * outH).fill(-1);
    
    for (let y = 0; y < outH; y++) {
        for (let x = 0; x < outW; x++) {
            const idx = y * outW + x;
            if (solid[idx] === 1) {
                let isBoundary = false;
                if (x > 0 && solid[idx - 1] === 0) isBoundary = true;
                else if (x < outW - 1 && solid[idx + 1] === 0) isBoundary = true;
                else if (y > 0 && solid[idx - outW] === 0) isBoundary = true;
                else if (y < outH - 1 && solid[idx + outW] === 0) isBoundary = true;
                
                if (isBoundary) {
                    nearestX[idx] = x;
                    nearestY[idx] = y;
                }
            }
        }
    }

    // Jump Flooding Algorithm
    let step = Math.pow(2, Math.ceil(Math.log2(Math.max(outW, outH))) - 1);
    const nextX = new Float32Array(outW * outH);
    const nextY = new Float32Array(outW * outH);

    while (step >= 1) {
        nextX.set(nearestX);
        nextY.set(nearestY);
        
        for (let y = 0; y < outH; y++) {
            for (let x = 0; x < outW; x++) {
                const idx = y * outW + x;
                
                for (let dy = -1; dy <= 1; dy++) {
                    for (let dx = -1; dx <= 1; dx++) {
                        const nx = x + dx * step;
                        const ny = y + dy * step;
                        if (nx >= 0 && nx < outW && ny >= 0 && ny < outH) {
                            const nIdx = ny * outW + nx;
                            const sx = nearestX[nIdx]!;
                            const sy = nearestY[nIdx]!;
                            if (sx !== -1 && sy !== -1) {
                                const currSx = nextX[idx]!;
                                const currSy = nextY[idx]!;
                                if (currSx === -1) {
                                    nextX[idx] = sx;
                                    nextY[idx] = sy;
                                } else {
                                    const distOld = (currSx - x)**2 + (currSy - y)**2;
                                    const distNew = (sx - x)**2 + (sy - y)**2;
                                    if (distNew < distOld) {
                                        nextX[idx] = sx;
                                        nextY[idx] = sy;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        nearestX.set(nextX);
        nearestY.set(nextY);
        step = Math.floor(step / 2);
    }

    const sdf = new Float32Array(outW * outH);
    const pixelSize = 51.2 / 256; 
    for (let y = 0; y < outH; y++) {
        for (let x = 0; x < outW; x++) {
            const idx = y * outW + x;
            const sx = nearestX[idx]!;
            const sy = nearestY[idx]!;
            let dist = 1000;
            if (sx !== -1) {
                dist = Math.sqrt((sx - x)**2 + (sy - y)**2);
            }
            dist *= pixelSize;
            if (solid[idx] === 1) {
                dist = -dist;
            }
            sdf[idx] = dist;
        }
    }
    return sdf;
}
