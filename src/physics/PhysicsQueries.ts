import type { QueryResult, SimulationParams } from './types';
import { MAX_QUERIES } from './types';
import type { Physics } from './Physics';
import { serializeQuery, deserializeQueryResult } from './Codec';

export type QueryTarget = 'xpbd' | 'obstacle' | 'mpm';

export class PhysicsQueries {
    private physics: Physics;
    private pendingQueries: { type: number, origin: Float32Array, dirOrRadius: Float32Array, maxDist: number, mask: number, resolve: Function }[] = [];
    private readingQueries: Function[] = [];
    private isQueryReadingBack = false;

    constructor(physics: Physics) {
        this.physics = physics;
    }

    async queryRadius(pos: Float32Array, radius: number, mask: number = 0xFFFFFFFF, target: QueryTarget = 'xpbd'): Promise<QueryResult> {
        return new Promise(resolve => {
            const type = target === 'xpbd' ? 2 : target === 'obstacle' ? 5 : 7;
            this.pendingQueries.push({ type, origin: pos, dirOrRadius: new Float32Array([radius, 0]), maxDist: 0, mask, resolve });
        });
    }

    async raycast(origin: Float32Array, dir: Float32Array, maxDist: number, mask: number = 0xFFFFFFFF, target: QueryTarget = 'xpbd'): Promise<QueryResult> {
        return new Promise(resolve => {
            const type = target === 'xpbd' ? 3 : target === 'obstacle' ? 6 : 8;
            this.pendingQueries.push({ type, origin, dirOrRadius: dir, maxDist, mask, resolve });
        });
    }

    async ping(id: number): Promise<number> {
        return new Promise(resolve => {
            this.pendingQueries.push({
                type: 4,
                origin: new Float32Array([0, 0]),
                dirOrRadius: new Float32Array([0, 0]),
                maxDist: 0,
                mask: id,
                resolve: (res: QueryResult) => resolve(res.hitIdx)
            });
        });
    }

    updateQueries(params: SimulationParams) {
        const p = this.physics;
        if (!p.ready || this.isQueryReadingBack || this.pendingQueries.length === 0) return;

        const batch = this.pendingQueries.splice(0, MAX_QUERIES);
        this.readingQueries = batch.map(b => b.resolve);

        const qData = new ArrayBuffer(batch.length * 64);
        const qView = new DataView(qData);

        for (let i = 0; i < batch.length; i++) {
            const b = batch[i]!;
            serializeQuery({
                qType: b.type,
                mask: b.mask,
                origin: [b.origin[0]!, b.origin[1]!],
                dir_or_radius: [b.dirOrRadius[0]!, b.dirOrRadius[1]!],
                maxDist: b.maxDist,
                pad: [0, 0, 0]
            }, qView, i * 64);
        }

        p.device.queue.writeBuffer(p.queryBuffer, 0, qData);

        // Update numQueries in the first params buffer using a simple sub-write to avoid full serialization
        const paramsHeader = new Uint32Array([batch.length]);
        p.device.queue.writeBuffer(p.paramsBuffers[0]!, 92, paramsHeader);

        const enc = p.device.createCommandEncoder();
        const pCmd = enc.beginComputePass();
        pCmd.setBindGroup(0, p.bindGroups[0]!);
        pCmd.setPipeline(p.pipelines['processQueries']!);
        pCmd.dispatchWorkgroups(Math.ceil(batch.length / 64));
        pCmd.end();

        enc.copyBufferToBuffer(p.queryResultBuffer, 0, p.queryStagingBuffer, 0, batch.length * 104);
        p.device.queue.submit([enc.finish()]);

        this.isQueryReadingBack = true;
        p.queryStagingBuffer.mapAsync(GPUMapMode.READ).then(() => {
            try {
                const resData = new ArrayBuffer(batch.length * 104);
                new Uint8Array(resData).set(new Uint8Array(p.queryStagingBuffer.getMappedRange(), 0, batch.length * 104));
                p.queryStagingBuffer.unmap();

                const view = new DataView(resData);

                for (let i = 0; i < this.readingQueries.length; i++) {
                    const res = deserializeQueryResult(view, i * 104);
                    this.readingQueries[i]!({
                        count: res.count,
                        hitType: res.hitType,
                        hitIdx: res.hitIdx,
                        distance: res.distance,
                        hitPos: new Float32Array(res.hitPos),
                        hitNormal: new Float32Array(res.hitNormal),
                        hits: res.hits.slice(0, res.count)
                    });
                }
            } finally {
                this.isQueryReadingBack = false;
                this.readingQueries = [];
            }
        }).catch(() => { this.isQueryReadingBack = false; });
    }
}
