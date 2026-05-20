import { vec2 } from 'wgpu-matrix';
import type { Vec2 } from './types';

/**
 * Converts screen mouse coordinates to game world coordinates accounting for camera zoom and position.
 */
export const getMouseWorld = (
    e: MouseEvent | WheelEvent,
    container: HTMLElement,
    bounds: { width: number; height: number },
    cameraPos: Float32Array,
    zoom: number = 1.0
): Vec2 => {
    const rect = container.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    
    const canvasAspect = rect.width / rect.height;
    const targetHeight = 14;
    const h = (targetHeight / 2) / zoom;
    const w = h * canvasAspect;
    
    return {
        x: x * w + cameraPos[0],
        y: y * h + cameraPos[1]
    };
};