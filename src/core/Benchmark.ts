import { Physics } from '../physics/Physics';
import { world, type Entity } from './ecs';
import { markRaw } from 'vue';

export interface BenchmarkResults {
    avg: number;
    min: number;
    max: number;
    jitter: number;
    samples: number[];
}

export class LatencyBenchmark {
    static async run(physics: Physics, count: number = 60): Promise<BenchmarkResults> {
        const samples: number[] = [];

        // Warmup
        for (let i = 0; i < 5; i++) {
            await physics.ping(i);
        }

        for (let i = 0; i < count; i++) {
            const start = performance.now();
            await physics.ping(i);
            const end = performance.now();
            samples.push(end - start);
        }

        const min = Math.min(...samples);
        const max = Math.max(...samples);
        const avg = samples.reduce((a, b) => a + b, 0) / samples.length;

        // Jitter (mean absolute deviation from avg)
        const jitter = samples.reduce((a, b) => a + Math.abs(b - avg), 0) / samples.length;

        return { avg, min, max, jitter, samples };
    }

    static formatResults(res: BenchmarkResults): string {
        return `GPU Readback Latency:
Avg: ${res.avg.toFixed(2)}ms
Min: ${res.min.toFixed(2)}ms
Max: ${res.max.toFixed(2)}ms
Jitter: ${res.jitter.toFixed(2)}ms
Approx Frames Delay: ${Math.round(res.avg / (1000 / 60))} frames`;
    }
}

const genId = () => Math.random().toString(36).substring(2, 9);

export class StressBenchmark {
    static async run(_physics: Physics) {
        // 1. Clear scene
        const entities = [...world.entities];
        for (const ent of entities) world.remove(ent);

        const spawnSilent = (x: number, y: number, mass: number): Entity => {
            const id = genId();
            const ent: Entity = markRaw({
                id,
                name: 'bench_p',
                tags: ['dynamic', 'bench'],
                pos: { x, y },
                rotation: 0,
                scale: { x: 1, y: 1 },
                mass,
                friction: 0.5,
                appearance: 2,
                flags: 0,
                isDirty: true,
                collider: {
                    shape: 'circle',
                    pos: { x: 0, y: 0 },
                    rotation: 0,
                    scale: { x: 1, y: 1 },
                    radius: 0.1,
                },
            });
            world.add(ent);
            return ent;
        };

        const linkSilent = (a: Entity, b: Entity, dist: number) => {
            world.add(markRaw({
                id: genId(),
                name: 'bench_l',
                tags: ['constraint', 'bench'],
                physicsConstraint: {
                    type: 0,
                    targetA: a.id!,
                    targetB: b.id!,
                    restValue: dist,
                    compliance: 0.0001,
                    index: -1,
                    isDirty: true,
                },
            }));
        };

        // Spawn cloth-like grid of particles + distance constraints
        const rows = 40;
        const cols = 50;
        const spacing = 0.3;
        const startX = -(cols * spacing) / 2;
        const startY = 5;

        const grid: Entity[][] = [];

        for (let y = 0; y < rows; y++) {
            grid[y] = [];
            for (let x = 0; x < cols; x++) {
                const p = spawnSilent(startX + x * spacing, startY - y * spacing, 0.1);
                grid[y]![x] = p;

                if (x > 0) linkSilent(grid[y]![x - 1]!, p, spacing);
                if (y > 0) linkSilent(grid[y - 1]![x]!, p, spacing);
            }
        }

        // Pin every 5th particle of the top row (mass=0 → static)
        for (let x = 0; x < cols; x += 5) {
            const p = grid[0]![x]!;
            p.mass = 0;
            p.isDirty = true;
        }

        console.log(`Stress test started: ${world.entities.length} entities spawned without UI registration.`);
    }
}
