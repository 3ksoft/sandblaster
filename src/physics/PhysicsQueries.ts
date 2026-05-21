import { MAX_QUERIES, type QueryResult, type SimulationParams } from "../types";
import {
	SIZEOF_Query,
	SIZEOF_QueryResult,
	deserializeQueryResult,
	serializeQuery,
} from "./Codec";
import type { Physics } from "./Physics";

export type QueryTarget = "xpbd" | "obstacle" | "mpm";

// Offset numQueries w SimulationState uniform (z auto-gen Codec.ts).
// Sprawdzić po każdej zmianie schematu.
const OFFSET_STATE_NUM_QUERIES = 84;

export class PhysicsQueries {
	private physics: Physics;
	private pendingQueries: Array<{
		type: number; origin: Float32Array; dirOrRadius: Float32Array;
		maxDist: number; mask: number; resolve: (r: QueryResult) => void;
	}> = [];
	private readingQueries: Array<(r: QueryResult) => void> = [];
	private isQueryReadingBack = false;

	constructor(physics: Physics) { this.physics = physics; }

	async queryRadius(pos: Float32Array, radius: number, mask: number = 0xFFFFFFFF, target: QueryTarget = "xpbd"): Promise<QueryResult> {
		return new Promise((resolve) => {
			const type = target === "xpbd" ? 2 : target === "obstacle" ? 5 : 7;
			this.pendingQueries.push({ type, origin: pos, dirOrRadius: new Float32Array([radius, 0]), maxDist: 0, mask, resolve });
		});
	}

	async raycast(origin: Float32Array, dir: Float32Array, maxDist: number, mask: number = 0xFFFFFFFF, target: QueryTarget = "xpbd"): Promise<QueryResult> {
		return new Promise((resolve) => {
			const type = target === "xpbd" ? 3 : target === "obstacle" ? 6 : 8;
			this.pendingQueries.push({ type, origin, dirOrRadius: dir, maxDist, mask, resolve });
		});
	}

	async ping(id: number): Promise<number> {
		return new Promise((resolve) => {
			this.pendingQueries.push({
				type: 4,
				origin: new Float32Array([0, 0]),
				dirOrRadius: new Float32Array([0, 0]),
				maxDist: 0,
				mask: id,
				resolve: (res) => resolve(res.hitIdx),
			});
		});
	}

	updateQueries(_params: SimulationParams) {
		const p = this.physics;
		if (!p.ready || this.isQueryReadingBack || this.pendingQueries.length === 0) return;

		const batch = this.pendingQueries.splice(0, MAX_QUERIES);
		this.readingQueries = batch.map((b) => b.resolve);

		const qData = new ArrayBuffer(batch.length * SIZEOF_Query);
		const qView = new DataView(qData);
		for (let i = 0; i < batch.length; i++) {
			const b = batch[i]!;
			serializeQuery({
				qType: b.type,
				mask: b.mask,
				origin: [b.origin[0]!, b.origin[1]!],
				dir_or_radius: [b.dirOrRadius[0]!, b.dirOrRadius[1]!],
				maxDist: b.maxDist,
			}, qView, i * SIZEOF_Query);
		}
		p.device.queue.writeBuffer(p.queryBuffer, 0, qData);

		// numQueries → write tylko ten u32 do state[ph=0] (zamiast pełnej serializacji).
		p.device.queue.writeBuffer(p.stateBuffers[0]!, OFFSET_STATE_NUM_QUERIES, new Uint32Array([batch.length]));

		const enc = p.device.createCommandEncoder();
		const pCmd = enc.beginComputePass();
		pCmd.setBindGroup(0, p.bindGroups0[0]!);
		pCmd.setBindGroup(1, p.sdfBindGroup);
		pCmd.setBindGroup(2, p.mpmBindGroup);
		pCmd.setBindGroup(3, p.queryBindGroup);
		pCmd.setPipeline(p.pipelines["processQueries"]!);
		pCmd.dispatchWorkgroups(Math.ceil(batch.length / 64));
		pCmd.end();

		const bytes = batch.length * SIZEOF_QueryResult;
		enc.copyBufferToBuffer(p.queryResultBuffer, 0, p.queryStagingBuffer, 0, bytes);
		p.device.queue.submit([enc.finish()]);

		this.isQueryReadingBack = true;
		p.queryStagingBuffer.mapAsync(GPUMapMode.READ).then(() => {
			try {
				const resData = new ArrayBuffer(bytes);
				new Uint8Array(resData).set(new Uint8Array(p.queryStagingBuffer.getMappedRange(), 0, bytes));
				p.queryStagingBuffer.unmap();

				const view = new DataView(resData);
				for (let i = 0; i < this.readingQueries.length; i++) {
					const res = deserializeQueryResult(view, i * SIZEOF_QueryResult);
					this.readingQueries[i]!({
						count: res.count,
						hitType: res.hitType,
						hitIdx: res.hitIdx,
						distance: res.distance,
						hitPos: new Float32Array(res.hitPos),
						hitNormal: new Float32Array(res.hitNormal),
						hits: res.hits.slice(0, res.count),
					});
				}
			} finally {
				this.isQueryReadingBack = false;
				this.readingQueries = [];
			}
		}).catch(() => { this.isQueryReadingBack = false; });
	}
}
