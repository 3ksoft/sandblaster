import { Physics, type SimulationParams } from '../physics/Physics';
import { CONSTRAINT_STRIDE } from '../physics/types';
import { BOUNDS, PHYSICS_CONFIG } from './constants';
import { world, type Entity } from './ecs';
import { Renderer } from '../render/Renderer';
import { WaterSim } from './WaterSim';
import { GasSim } from './GasSim';

/**
 * AppEngine handles the main loop, GPU physics stepping, and CPU-GPU synchronization.
 */
export class AppEngine {
    canvas: HTMLCanvasElement;
    device!: GPUDevice;
    renderer!: Renderer;
    physics!: Physics;
    water!: WaterSim;
    gas!: GasSim;

    alive = true;
    isPaused = true;
    stepPending = false;
    frameCount = 0;
    lastTime = performance.now();
    accumulator = 0;
    onFpsUpdate?: (fps: number) => void;
    selectedEntities = new Set<Entity>();

    private fpsTimer = 0;
    private fpsFrameCount = 0;
    protected lastObstacleCount = -1;

    params: SimulationParams = {
        dt: PHYSICS_CONFIG.DT,
        substeps: PHYSICS_CONFIG.SUBSTEPS,
        gravity: new Float32Array(PHYSICS_CONFIG.GRAVITY),
        worldBounds: new Float32Array([-BOUNDS.width/2, -BOUNDS.height/2, BOUNDS.width/2, BOUNDS.height/2]),
        constraintIterations: PHYSICS_CONFIG.CONSTRAINT_ITERATIONS,
        collisionIterations: PHYSICS_CONFIG.COLLISION_ITERATIONS,
        isPaused: true,
        mpmDamping: 0.99995,
        globalDamping: PHYSICS_CONFIG.GLOBAL_DAMPING,
        enableParticleCollisions: PHYSICS_CONFIG.ENABLE_PARTICLE_COLLISIONS,
        enableEdgeCollisions: PHYSICS_CONFIG.ENABLE_EDGE_COLLISIONS
    };

    constructor(container: HTMLElement) {
        this.canvas = document.createElement('canvas');
        this.canvas.width = container.clientWidth;
        this.canvas.height = container.clientHeight;
        this.canvas.style.position = 'absolute';
        container.appendChild(this.canvas);
        
        // Cleanup GPU resources when entities are removed from ECS
        world.onEntityRemoved.subscribe((ent) => {
            if (ent.physicsParticle) this.physics.releaseParticles([ent.physicsParticle.index]);
            if (ent.physicsConstraint?.index !== undefined && ent.physicsConstraint.index !== -1) {
                this.physics.releaseConstraints([ent.physicsConstraint.index]);
            }
            if (ent.mesh) {
                this.physics.releaseParticles(ent.mesh.particleIndices);
                this.physics.releaseConstraints(ent.mesh.constraintIndices);
                this.renderer?.releaseMesh(ent.mesh);
            }
        });
    }

    async init() {
        const adapter = await navigator.gpu.requestAdapter();
        if(!adapter) {
            throw new Error('No WebGPU adapter found');
        }
        
        const requiredLimits = {maxStorageBuffersPerShaderStage: 10};
        this.device = await adapter.requestDevice({
            requiredLimits: requiredLimits,
        });

        this.physics = new Physics(this.device);
        await this.physics.init();
        
        this.renderer = new Renderer(this.device, this.canvas);
        await this.renderer.init(this.physics);

        this.water = new WaterSim(this.device);
        await this.water.init(this.renderer.format, this.renderer.vpBuffer);
        this.renderer.water = this.water;

        this.gas = new GasSim(this.device);
        await this.gas.init(this.renderer.format, this.renderer.vpBuffer);
        this.renderer.gas = this.gas;

        (window as any).engine = this;
        this.animate();
    }

    dispose() {
        this.alive = false;
        this.canvas.remove();
    }

    clearScene() {
        const entities = [...world.entities];
        for (const ent of entities) {
            world.remove(ent);
        }
        this.selectedEntities.clear();
    }

    protected onUpdate() {}

    private syncToGPU() {
        if (!this.physics.ready) return;

        // Sync Static Obstacles if the count changed
        const obstacles = Array.from(world.with('collider')).filter(e => e.mass === 0);
        const currentCount = obstacles.length;
        
        let obstacleDirty = currentCount !== this.lastObstacleCount;
        if (!obstacleDirty) {
            for (const ent of obstacles) {
                if (ent.isDirty || this.selectedEntities.has(ent)) {
                    obstacleDirty = true;
                    break;
                }
            }
        }

        if (obstacleDirty) {
            let obsIdx = 0;
            for (const ent of obstacles) {
                const rot = ent.rotation || 0;
                const scaleX = ent.scale?.x || 1;
                const scaleY = ent.scale?.y || 1;
                const c = ent.collider!;
                
                let type = 0; let p = [0,0,0,0];
                if (c.shape === 'circle') { type = 0; p = [c.radius * scaleX, 0, 0, 0]; }
                else if (c.shape === 'box') { type = 1; p = [c.halfSize.x * scaleX, c.halfSize.y * scaleY, 0, 0]; }
                else if (c.shape === 'inverted_box') { type = 2; p = [c.halfSize.x * scaleX, c.halfSize.y * scaleY, 0, 0]; }
                else if (c.shape === 'rounded_box') { type = 3; p = [c.halfSize.x * scaleX, c.halfSize.y * scaleY, c.radius * ((scaleX+scaleY)/2), 0]; }

                this.physics.setObstacle(obsIdx++, new Float32Array([ent.pos!.x, ent.pos!.y]), rot, type, new Float32Array(p), ent.appearance || 1, ent.flags || 0);
                ent.isDirty = false;
            }
            const oldObsCount = this.physics.numObstacles;
            for (let i = obsIdx; i < oldObsCount; i++) {
                this.physics.setObstacle(i, new Float32Array([0,0]), 0, 0, new Float32Array([0,0,0,0]), 0, 0);
            }
            this.physics.numObstacles = obsIdx;
            this.lastObstacleCount = currentCount;
        }

        // Track entities that must be simulated even during pause (e.g. ropes being built)
        const buildingSegments = new Set<string>();
        for (const rope of world.entities.filter(e => e.physicsRope)) {
            if (rope.tags?.includes('building')) {
                for (const segId of rope.physicsRope!.segments) buildingSegments.add(segId);
            }
        }

        // Sync Dynamic Bodies / Particles
        for (const ent of world.entities.filter(e => e.mass !== undefined && e.mass > 0 && e.pos)) {
            let isNew = false;
            if (!ent.physicsParticle) {
                const [idx] = this.physics.allocateParticles(1);
                if (idx !== undefined) {
                    ent.physicsParticle = { index: idx };
                    isNew = true;
                }
            }
            
            if (ent.physicsParticle) {
                const isSelected = this.selectedEntities.has(ent);
                const isSimAlways = buildingSegments.has(ent.id!) || ent.tags?.includes('building');

                let nextFlags = ent.flags || 0;
                if (isSelected) nextFlags |= 1; else nextFlags &= ~1;
                if (isSimAlways) nextFlags |= 2; else nextFlags &= ~2;

                const pArr = new Float32Array([ent.pos!.x, ent.pos!.y]);
                if (isNew || nextFlags !== ent.flags || ent.isDirty) {
                    ent.flags = nextFlags;
                    ent.isDirty = false;
                    let r = 0.5;
                    if (ent.collider?.shape === 'circle') r = ent.collider.radius;
                    else if (ent.collider?.shape === 'rounded_box') r = ent.collider.radius;

                    this.physics.setParticle(ent.physicsParticle.index, pArr, pArr, ent.mass!, ent.friction || 0.5, r, ent.appearance || 2, ent.flags || 0);
                }
            }
        }

        // Sync Constraints
        for (const ent of world.entities.filter(e => e.physicsConstraint)) {
            const c = ent.physicsConstraint!;
            if (c.index === undefined || c.index === -1) {
                const [idx] = this.physics.allocateConstraints(1);
                if (idx !== undefined) c.index = idx;
            }

            if (c.index !== undefined && c.index !== -1) {
                if (!c.isSynced || c.isDirty) {
                    const entA = world.entities.find(e => e.id === c.targetA);
                    const aIdx = entA?.physicsParticle?.index;
                    let bIdx = -1;
                    let cIdx = -1;
                    let anchor = new Float32Array([0, 0]);
                    
                    if (typeof c.targetB !== 'string') {
                        anchor = new Float32Array([c.targetB.x, c.targetB.y]);
                    } else {
                        const tEnt = world.entities.find(e => e.id === c.targetB);
                        if (tEnt?.physicsParticle) {
                            bIdx = tEnt.physicsParticle.index;
                        } else if (tEnt?.pos) {
                            anchor = new Float32Array([tEnt.pos.x, tEnt.pos.y]);
                        }
                    }

                    if (c.targetC) {
                        const entC = world.entities.find(e => e.id === c.targetC);
                        if (entC?.physicsParticle) cIdx = entC.physicsParticle.index;
                    }

                    if (aIdx !== undefined) {
                        c.color = this.physics.assignColor(aIdx, bIdx, cIdx);
                        this.physics.setConstraint(c.index, aIdx, bIdx, cIdx, c.color!, c.type, c.restValue, c.compliance, anchor);
                        c.isSynced = true;
                        c.isDirty = false;
                    }
                }
            }
        }
    }

    private processBreakableConstraints() {
        const toRemove: Entity[] = [];
        for (const ent of world.entities) {
            const c = ent.physicsConstraint;
            if (!c) continue;
            const dur = c.durability;
            if (!dur || dur <= 0 || c.unbreakable) continue;
            if (c.index === undefined || c.index === -1 || !c.isSynced) continue;

            const cObj = this.physics.getConstraint(c.index);
            const idxA = cObj.idxA;
            const idxB = cObj.idxB;
            if (idxA < 0) continue;

            const restValue = cObj.restValue;
            const pA = this.physics.getParticle(idxA);
            const ax = pA.pos[0]!;
            const ay = pA.pos[1]!;
            let bx: number, by: number;
            if (idxB < 0) {
                bx = cObj.extra[0]!;
                by = cObj.extra[1]!;
            } else {
                const pB = this.physics.getParticle(idxB);
                bx = pB.pos[0]!;
                by = pB.pos[1]!;
            }

            const dx = ax - bx, dy = ay - by;
            if (Math.abs(Math.sqrt(dx * dx + dy * dy) - restValue) > dur) {
                toRemove.push(ent);
            }
        }

        for (const ent of toRemove) world.remove(ent);
    }

    private syncFromGPU() {
        if(this.frameCount % 30 !== 0) return // sync gui, every 1/2 second

        for (const ent of world.entities.filter(e => e.physicsParticle && e.pos)) {
            const p = this.physics.getParticle(ent.physicsParticle!.index);
            ent.pos!.x = p.pos[0]!;
            ent.pos!.y = p.pos[1]!;
        }

        for (const ent of world.entities.filter(e => e.mesh && e.pos)) {
            const m = ent.mesh!;
            if (m.particleIndices.length === 0) continue;
            let cx = 0, cy = 0;
            for (const pIdx of m.particleIndices) {
                const p = this.physics.getParticle(pIdx);
                cx += p.pos[0]!;
                cy += p.pos[1]!;
            }
            ent.pos!.x = cx / m.particleIndices.length;
            ent.pos!.y = cy / m.particleIndices.length;
        }
    }

    animate() {
        if (!this.alive) return;
        requestAnimationFrame(() => this.animate());

        const now = performance.now();
        let frameTime = (now - this.lastTime) / 1000;
        if (frameTime > 0.25) frameTime = 0.25; // Prevents spiral of death
        this.lastTime = now;
        this.accumulator += frameTime;

        this.fpsFrameCount++;
        this.fpsTimer += frameTime;
        if (this.fpsTimer >= 1.0) {
            this.onFpsUpdate?.(this.fpsFrameCount);
            this.fpsFrameCount = 0;
            this.fpsTimer -= 1.0;
        }

        this.syncToGPU();
        
        let steps = 0;
        this.params.isPaused = this.isPaused;
        if (this.stepPending) {
            this.stepPending = false;
            this.physics.step({ ...this.params, isPaused: false });
            this.accumulator = 0;
        } else {
            while (this.accumulator >= this.params.dt && steps < 5) {
                this.physics.step(this.params);
                this.accumulator -= this.params.dt;
                steps++;
            }
        }
        
        this.physics.updateQueries(this.params);

        // terrainCanvas lives on EditorEngine; it isn't populated until after
        // super.init() returns, so the first few animate ticks can fire before it
        // exists. Skip the texture upload until the subclass is ready.
        const terrainCanvas = (this as any).terrainCanvas as OffscreenCanvas | undefined;

        if (this.water && this.renderer && terrainCanvas) {
            this.water.updateTerrainTexture(terrainCanvas);
            if (!this.isPaused) {
                this.water.step(this.renderer.lastVP);
            }
        }

        if (this.gas && this.renderer && terrainCanvas) {
            this.gas.updateTerrainTexture(terrainCanvas);
            if (!this.isPaused) {
                this.gas.step(this.renderer.lastVP);
            }
        }

        if (!this.isPaused) {
            for (const ent of world.entities.filter(e => e.fluidEmitter && e.pos)) {
                const em = ent.fluidEmitter!;
                if (em.mode === 'emitter' && this.frameCount % Math.max(1, 11 - em.rate) === 0) {
                    const spacing = 0.15;
                    this.physics.spawnFluid(ent.pos!.x - em.radius/2, ent.pos!.y - em.radius/2, em.radius, em.radius, spacing, em.type_mat, em.color, em.mass, em.bulk, em.gamma);
                } else if (em.mode === 'absorber') {
                    this.physics.eraseMpmRadius(ent.pos!, em.radius);
                }
            }
        }

        // Draw Gizmos for interactive entities that have no physical body but should be visible
        for (const ent of world.entities.filter(e => e.fluidEmitter && e.pos)) {
            const color = ent.fluidEmitter!.mode === 'emitter' ? "rgba(0, 153, 255, 0.3)" : "rgba(255, 51, 51, 0.3)";
            const radius = ent.fluidEmitter!.radius || 1.0;
            const isSelected = this.selectedEntities.has(ent);
            
            this.renderer.addRenderable({
                pos: { ...ent.pos! },
                collider: { shape: 'circle', pos: {x:0, y:0}, rotation: 0, scale: {x:1, y:1}, radius },
                tint: color,
                opacity: isSelected ? 0.8 : 0.4
            });
        }
        this.frameCount++;

        this.syncFromGPU();
        this.processBreakableConstraints();
        this.onUpdate();
        this.renderer.render();
    }
}
