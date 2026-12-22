/**
 * sandometer — GPU pass timing probe.
 *
 * Design constraint, and the reason this is a probe rather than a feature:
 * with no probe attached the engine must emit exactly the command stream it
 * emitted before. Instrumentation therefore only ever *decorates a pass
 * descriptor*; it never reorders, splits or inserts work. A submission with no
 * probe pays one nullish check per compute pass and nothing else.
 *
 * What it can and cannot see:
 *
 * - WebGPU writes timestamps only at pass boundaries, so granularity is one
 *   pass (compute or render). Per-dispatch and per-draw numbers are not
 *   obtainable without splitting passes, which changes the schedule being
 *   measured — that decision belongs to the caller, not here.
 * - `timestamp-query` is an optional feature and must be requested at device
 *   creation. When it is absent, attach() returns null instead of silently
 *   producing zeros.
 * - Browsers quantize timestamp values (Chrome to ~100µs) while native backends
 *   report full resolution. Reports carry the observed resolution so callers
 *   can tell a real measurement from a quantization floor.
 */

import { GPU_BUFFER_USAGE, GPU_MAP_MODE } from "./gpu";

/** Nanoseconds, as reported by the backend's timestamp domain. */
export type Nanoseconds = number;

export interface SandometerOptions {
	/**
	 * Passes instrumented per submission. Passes beyond this are executed
	 * untouched and counted in `skipped`.
	 */
	capacity?: number;
	label?: string;
}

export type SandometerPassKind = "compute" | "render";

/**
 * Any pass descriptor carrying timestamp writes. The compute and render
 * variants are structurally identical, so one code path decorates both.
 */
type TimestampablePassDescriptor =
	| GPUComputePassDescriptor
	| GPURenderPassDescriptor;

export interface SandometerPass {
	/** Position within the submission, across both pass kinds. */
	index: number;
	kind: SandometerPassKind;
	label: string;
	durationNs: Nanoseconds;
	/**
	 * Start of the pass relative to the earliest timed pass of the submission.
	 * The gap before a pass (its offset minus the previous pass's end) is GPU
	 * time no timestamp covers: barriers, layout transitions, commands encoded
	 * between passes (copies, clears, query resolves) and idle.
	 */
	offsetNs: Nanoseconds;
}

export interface SandometerReport {
	passes: SandometerPass[];
	/** Sum of pass durations. Excludes gaps between passes. */
	gpuNs: Nanoseconds;
	/**
	 * GPU time from the beginning of the first timed pass to the end of the
	 * last one. `spanNs - gpuNs` is GPU work and idle between passes;
	 * `wallMs - spanNs` is everything outside the GPU timeline (encoding,
	 * queueing, completion notification).
	 */
	spanNs: Nanoseconds;
	/** Wall time from submit() to queue completion, for comparison. */
	wallMs: number;
	/**
	 * Passes that exceeded capacity or ran while a readback was pending. They
	 * executed normally but are absent from `passes`.
	 */
	skipped: number;
	/**
	 * Smallest non-zero duration observed. On a quantizing backend this is the
	 * quantization step, not a measurement.
	 */
	resolutionNs: Nanoseconds;
}

const TIMESTAMP_BYTES = 8;
const DEFAULT_CAPACITY = 256;

export class Sandometer {
	private readonly querySet: GPUQuerySet;
	private readonly resolveBuffer: GPUBuffer;
	private readonly readBuffer: GPUBuffer;
	private readonly labels: string[] = [];
	private readonly kinds: SandometerPassKind[] = [];
	private used = 0;
	private skipped = 0;
	private busy = false;
	private startedAt = 0;
	private destroyed = false;

	private constructor(
		private readonly device: GPUDevice,
		readonly capacity: number,
		label: string,
	) {
		this.querySet = device.createQuerySet({
			label: `${label}.queries`,
			type: "timestamp",
			count: capacity * 2,
		});
		const bytes = capacity * 2 * TIMESTAMP_BYTES;
		this.resolveBuffer = device.createBuffer({
			label: `${label}.resolve`,
			size: bytes,
			usage: GPU_BUFFER_USAGE.QUERY_RESOLVE | GPU_BUFFER_USAGE.COPY_SRC,
		});
		this.readBuffer = device.createBuffer({
			label: `${label}.readback`,
			size: bytes,
			usage: GPU_BUFFER_USAGE.COPY_DST | GPU_BUFFER_USAGE.MAP_READ,
		});
	}

	static supported(device: GPUDevice): boolean {
		// Defensive: pure unit-test devices may not model the feature set at all.
		return device.features?.has?.("timestamp-query") ?? false;
	}

	/**
	 * Create a probe, or null when the device was not created with
	 * `timestamp-query`. Returning null rather than throwing keeps profiling an
	 * optional capability at every call site.
	 */
	static create(device: GPUDevice, options: SandometerOptions = {}): Sandometer | null {
		if (!Sandometer.supported(device)) return null;
		const capacity = Math.max(1, Math.floor(options.capacity ?? DEFAULT_CAPACITY));
		return new Sandometer(device, capacity, options.label ?? "sandometer");
	}

	/**
	 * Start a new measurement window, discarding the previous one.
	 *
	 * `engine.submit()` calls this for you. Call it yourself when you drive a
	 * command encoder Sandblaster does not own — pair it with `resolve()` on the
	 * same encoder, or the probe keeps accumulating passes across frames until
	 * it runs out of capacity.
	 */
	beginFrame(): void {
		this.labels.length = 0;
		this.kinds.length = 0;
		this.used = 0;
		this.skipped = 0;
		this.startedAt = performance.now();
	}

	/**
	 * @internal Attach timestamp writes to one pass descriptor.
	 *
	 * A descriptor that already carries timestampWrites is returned untouched:
	 * the caller's own instrumentation wins, and WebGPU permits only one set.
	 */
	_decorate<D extends TimestampablePassDescriptor>(
		descriptor: D,
		kind: SandometerPassKind,
	): D {
		if (this.destroyed || this.busy || descriptor.timestampWrites !== undefined) {
			if (!this.destroyed && descriptor.timestampWrites === undefined) this.skipped++;
			return descriptor;
		}
		if (this.used >= this.capacity) {
			this.skipped++;
			return descriptor;
		}
		const index = this.used++;
		this.labels.push(descriptor.label ?? `${kind} pass ${index}`);
		this.kinds.push(kind);
		return {
			...descriptor,
			timestampWrites: {
				querySet: this.querySet,
				beginningOfPassWriteIndex: index * 2,
				endOfPassWriteIndex: index * 2 + 1,
			},
		};
	}

	/**
	 * Encode the query resolve and readback copy.
	 *
	 * `engine.submit()` calls this for you. On an encoder you own, call it after
	 * every instrumented pass has been recorded and before `finish()` — a
	 * resolve encoded earlier reads back timestamps the GPU has not written yet.
	 * Encoding no passes is a no-op.
	 */
	resolve(encoder: GPUCommandEncoder): void {
		if (this.destroyed || this.busy || this.used === 0) return;
		const count = this.used * 2;
		encoder.resolveQuerySet(this.querySet, 0, count, this.resolveBuffer, 0);
		encoder.copyBufferToBuffer(
			this.resolveBuffer,
			0,
			this.readBuffer,
			0,
			count * TIMESTAMP_BYTES,
		);
		this.busy = true;
	}

	/**
	 * Read the last submission's timings.
	 *
	 * Awaits queue completion, so the wall time reported here is the honest
	 * cost of the submission including any queueing.
	 */
	async read({ keepEqualTimestamps = false }: { keepEqualTimestamps?: boolean } = {}): Promise<SandometerReport> {
		const skipped = this.skipped;
		if (this.destroyed || this.used === 0) {
			return { passes: [], gpuNs: 0, spanNs: 0, wallMs: 0, skipped, resolutionNs: 0 };
		}
		// Snapshot before the first await: on a live RAF loop the next
		// engine.submit() calls beginFrame(), which clears labels/kinds/used
		// while this read is still waiting for the queue. Without the snapshot
		// the report came back empty or with another frame's labels.
		const used = this.used;
		const labels = this.labels.slice(0, used);
		const kinds = this.kinds.slice(0, used);
		const startedAt = this.startedAt;
		await this.device.queue.onSubmittedWorkDone();
		const wallMs = performance.now() - startedAt;

		await this.readBuffer.mapAsync(GPU_MAP_MODE.READ);
		const stamps = new BigUint64Array(this.readBuffer.getMappedRange().slice(0));
		this.readBuffer.unmap();
		this.busy = false;

		// Offsets are relative to the earliest valid begin, so they stay small
		// numbers regardless of the backend's timestamp epoch.
		let firstBegin: bigint | undefined;
		let lastEnd: bigint | undefined;
		// A short pass can begin and end in the same timer tick. Benchmarks
		// need those samples to avoid biasing the mean toward longer passes.
		// A pair of zeroes may also be an unwritten query, so never count it.
		const valid = (begin: bigint, end: bigint) =>
			end > begin || (keepEqualTimestamps && begin !== 0n && end === begin);
		for (let index = 0; index < used; index++) {
			const begin = stamps[index * 2]!;
			const end = stamps[index * 2 + 1]!;
			if (!valid(begin, end)) continue;
			if (firstBegin === undefined || begin < firstBegin) firstBegin = begin;
			if (lastEnd === undefined || end > lastEnd) lastEnd = end;
		}

		const passes: SandometerPass[] = [];
		let gpuNs = 0;
		let resolutionNs = Number.POSITIVE_INFINITY;
		for (let index = 0; index < used; index++) {
			const begin = stamps[index * 2]!;
			const end = stamps[index * 2 + 1]!;
			if (!valid(begin, end)) continue;
			const durationNs = Number(end - begin);
			passes.push({
				index,
				kind: kinds[index] ?? "compute",
				label: labels[index] ?? `pass ${index}`,
				durationNs,
				offsetNs: Number(begin - firstBegin!),
			});
			gpuNs += durationNs;
			if (durationNs > 0 && durationNs < resolutionNs) resolutionNs = durationNs;
		}
		return {
			passes,
			gpuNs,
			spanNs:
				firstBegin !== undefined && lastEnd !== undefined ? Number(lastEnd - firstBegin) : 0,
			wallMs,
			skipped,
			resolutionNs: Number.isFinite(resolutionNs) ? resolutionNs : 0,
		};
	}

	destroy(): void {
		if (this.destroyed) return;
		this.destroyed = true;
		this.querySet.destroy();
		this.resolveBuffer.destroy();
		this.readBuffer.destroy();
	}
}
