import type { Physics } from '@/physics/Physics';

export interface Viewport {
    /** World units visible (centered). */
    worldWidth: number;
    worldHeight: number;
}

function makeTransform(canvas: HTMLCanvasElement, vp: Viewport) {
    const scaleX = canvas.width / vp.worldWidth;
    const scaleY = canvas.height / vp.worldHeight;
    const scale = Math.min(scaleX, scaleY);
    const ox = canvas.width / 2;
    const oy = canvas.height / 2;
    return (wx: number, wy: number): [number, number] => [ox + wx * scale, oy - wy * scale];
}

export function clearCanvas(ctx: CanvasRenderingContext2D) {
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.fillStyle = '#0f0f12';
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
}

export function drawParticles(
    ctx: CanvasRenderingContext2D,
    physics: Physics,
    vp: Viewport,
    color = '#4af',
    activeOnly = true,
) {
    const w2c = makeTransform(ctx.canvas, vp);
    const highest = physics.state.highestParticleIdx;

    for (let idx = 0; idx <= highest; idx++) {
        const p = physics.getParticle(idx);
        if (activeOnly && p.mass <= 0) continue;
        const [cx, cy] = w2c(p.pos[0]!, p.pos[1]!);
        const r = Math.max(2, p.radius * (ctx.canvas.width / vp.worldWidth));
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
    }
}

export function drawConstraints(
    ctx: CanvasRenderingContext2D,
    physics: Physics,
    vp: Viewport,
    opts: { interior?: string; boundary?: string; broken?: string } = {},
) {
    const w2c = makeTransform(ctx.canvas, vp);
    const highest = physics.state.highestConstraintIdx;
    const interior = opts.interior ?? 'rgba(100,200,100,0.3)';
    const boundary = opts.boundary ?? 'rgba(255,200,50,0.8)';

    for (let idx = 0; idx <= highest; idx++) {
        const c = physics.getConstraint(idx);
        if (c.idxA < 0 || c.idxB < 0) continue;

        const cType = c.cType_color & 0xFFFF;
        if ((cType & 0xFF) !== 0) continue; // only distance constraints

        const isBoundary = (cType & 0x100) !== 0;
        const pA = physics.getParticle(c.idxA);
        const pB = physics.getParticle(c.idxB);
        
        const [ax, ay] = w2c(pA.pos[0]!, pA.pos[1]!);
        const [bx, by] = w2c(pB.pos[0]!, pB.pos[1]!);

        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.strokeStyle = isBoundary ? boundary : interior;
        ctx.lineWidth = isBoundary ? 1.5 : 0.8;
        ctx.stroke();
    }
}

export function drawVelocities(
    ctx: CanvasRenderingContext2D,
    physics: Physics,
    vp: Viewport,
    scale = 20,
    color = 'rgba(255,80,80,0.7)',
) {
    const w2c = makeTransform(ctx.canvas, vp);
    const highest = physics.state.highestParticleIdx;

    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    for (let idx = 0; idx <= highest; idx++) {
        const p = physics.getParticle(idx);
        if (p.mass <= 0) continue;
        const vx = (p.pos[0]! - p.prevPos[0]!) * scale;
        const vy = (p.pos[1]! - p.prevPos[1]!) * scale;
        if (Math.abs(vx) + Math.abs(vy) < 0.5) continue;

        const [ax, ay] = w2c(p.pos[0]!, p.pos[1]!);
        const [bx, by] = w2c(p.pos[0]! + vx, p.pos[1]! + vy);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
    }
}

export function drawHud(
    ctx: CanvasRenderingContext2D,
    metrics: Record<string, number>,
    x = 8,
    y = 16,
    lineHeight = 14,
) {
    ctx.font = '11px monospace';
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    const lines = Object.entries(metrics);
    ctx.fillRect(x - 2, y - lineHeight + 2, 180, lines.length * lineHeight + 4);
    ctx.fillStyle = '#aef';
    for (const [k, v] of lines) {
        ctx.fillText(`${k}: ${typeof v === 'number' ? v.toFixed(5) : v}`, x, y);
        y += lineHeight;
    }
}
