import { AppEngine } from './core/AppEngine';
import { getMouseWorld } from './core/utils';
import { BOUNDS } from './core/constants';
import { defaultParamValues } from './core/SimParams';

const container = document.getElementById('app')!;

const engine = new AppEngine(container);
await engine.init();
engine.isPaused = false;

// Cap live MPM particles; oldest get recycled (FIFO) once the cap is hit.
engine.physics.setMpmCap(15000);

// Frame the whole MPM domain (centered at origin) so falling particles stay
// in view instead of streaming off-screen.
engine.renderer.updateCamera(new Float32Array([0, 0]), 0.14);

const canvas = engine.canvas;

const defaults = defaultParamValues();
const RADIUS = 0.5;
const SPACING = 0.27;
const COLOR = 0x00aaff;
const MASS = 0.33;
const BULK = defaults.mpmBulkModulus;
const GAMMA = defaults.mpmGamma;

let pointer: { clientX: number; clientY: number } | null = null;

canvas.addEventListener('pointermove', (e) => {
    pointer = { clientX: e.clientX, clientY: e.clientY };
});
canvas.addEventListener('pointerleave', () => {
    pointer = null;
});

// Continuously emit from the cursor position, once per frame.
function emit() {
    requestAnimationFrame(emit);
    if (!pointer) return;
    const p = getMouseWorld(pointer as MouseEvent, canvas, BOUNDS, engine.renderer.cameraPos, engine.renderer.cameraZoom);
    engine.physics.spawnFluid(
        p.x - RADIUS, p.y - RADIUS, RADIUS * 2, RADIUS * 2,
        SPACING, 0, COLOR, MASS, BULK, GAMMA, false
    );
}
requestAnimationFrame(emit);

window.addEventListener('resize', () => {
    canvas.width = container.clientWidth;
    canvas.height = container.clientHeight;
    engine.renderer.updateCamera(engine.renderer.cameraPos, engine.renderer.cameraZoom);
});
