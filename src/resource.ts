interface RuntimeTypeCodec {
	deserialize(view: DataView, offset?: number, outObj?: unknown): unknown;
	serialize(value: unknown, view: DataView, offset?: number): void;
}

import type {
	ArkType,
	BufferReadbackOptions,
	BufferRepresentation,
	BufferResource,
	BufferWriteOptions,
	CompiledBufferInfo,
	SandblasterBufferDescriptor,
} from "./types";
import { GPU_BUFFER_USAGE, GPU_MAP_MODE } from "./gpu";

export class BufferResourceImpl<T extends ArkType>
	implements BufferResource<T>
{
	readonly kind = "buffer" as const;
	private gpuBuffer: GPUBuffer | undefined;
	private device: GPUDevice | undefined;
	private info: CompiledBufferInfo | undefined;
	private codec: RuntimeTypeCodec | undefined;
	private staging: GPUBuffer | undefined;
	private readbackPromise: Promise<T["infer"] | T["infer"][] | null> | undefined;

	constructor(
		readonly id: number,
		/** Undefined for resources rebuilt from a linked artifact. */
		readonly type: T | undefined,
		readonly descriptor: SandblasterBufferDescriptor<T>,
		/**
		 * Resolved schema root name. Named scope types keep their exported
		 * name; anonymous types carry an internal key (`_buffer_<id>`) that is
		 * only used as the plan/WGSL identifier.
		 */
		readonly typeName: string,
	) {}

	/** Physical memory format for this buffer. Defaults to 'native'. */
	get representation(): BufferRepresentation {
		return this.descriptor.representation ?? "native";
	}

	get ready(): boolean {
		return !!this.gpuBuffer;
	}

	get gpu(): GPUBuffer {
		if (!this.gpuBuffer) {
			throw new Error("GPUBuffer is not available before engine.compile().");
		}
		return this.gpuBuffer;
	}

	get compiledInfo(): CompiledBufferInfo {
		if (!this.info) {
			throw new Error("Buffer layout is not available before engine.compile().");
		}
		return this.info;
	}

	_materialize(
		device: GPUDevice,
		buffer: GPUBuffer,
		info: CompiledBufferInfo,
		codec: RuntimeTypeCodec,
	): void {
		this.device = device;
		this.gpuBuffer = buffer;
		this.info = info;
		this.codec = codec;
	}

	encodeInitialValue(): ArrayBuffer | null {
		if (!this.info || !this.codec || this.descriptor.value === undefined) {
			return null;
		}
		const bytes = new ArrayBuffer(this.info.byteSize);
		const view = new DataView(bytes);
		if (this.info.count === 1) {
			this.codec.serialize(this.descriptor.value, view, 0);
			return bytes;
		}

		if (!Array.isArray(this.descriptor.value)) {
			throw new Error(
				`Buffer '${this.descriptor.label ?? this.info.typeName}' has count ${this.info.count}, so its initial value must be an array.`,
			);
		}
		if (this.descriptor.value.length > this.info.count) {
			throw new Error(
				`Initial value contains ${this.descriptor.value.length} records, but buffer count is ${this.info.count}.`,
			);
		}
		for (let i = 0; i < this.descriptor.value.length; i++) {
			this.codec.serialize(
				this.descriptor.value[i],
				view,
				i * this.info.physicalStride,
			);
		}
		return bytes;
	}

	encodeInto(value: T["inferIn"], view: DataView, offset = 0): void {
		if (!this.info || !this.codec) {
			throw new Error("Cannot encode a buffer record before engine.compile().");
		}
		if (offset < 0 || offset + this.info.physicalStride > view.byteLength) {
			throw new RangeError(
				`Encoded buffer record [${offset}, ${offset + this.info.physicalStride}) exceeds target view size ${view.byteLength}.`,
			);
		}
		this.codec.serialize(value, view, offset);
	}

	write(value: T["inferIn"], options: BufferWriteOptions = {}): void {
		if (!this.device || !this.gpuBuffer || !this.info || !this.codec) {
			throw new Error("Cannot write a buffer before engine.compile().");
		}
		const index = options.index ?? 0;
		if (index >= this.info.count) {
			throw new RangeError(
				`Buffer write index ${index} is outside count ${this.info.count}.`,
			);
		}
		const bytes = new ArrayBuffer(this.info.physicalStride);
		this.codec.serialize(value, new DataView(bytes), 0);
		this.device.queue.writeBuffer(
			this.gpuBuffer,
			index * this.info.physicalStride,
			bytes,
		);
	}

	async readback(
		options: BufferReadbackOptions = {},
	): Promise<T["infer"] | T["infer"][] | null> {
		if (!this.device || !this.gpuBuffer || !this.info || !this.codec) {
			throw new Error("Cannot read a buffer before engine.compile().");
		}
		if (!this.descriptor.readback) {
			throw new Error(
				"Buffer readback was not enabled. Set readback: true in its descriptor.",
			);
		}

		if (this.readbackPromise) {
			if (options.dropIfBusy !== false) return null;
			await this.readbackPromise;
		}

		const task = this.performReadback(options);
		this.readbackPromise = task;
		try {
			return await task;
		} finally {
			this.readbackPromise = undefined;
		}
	}

	private async performReadback(
		options: BufferReadbackOptions,
	): Promise<T["infer"] | T["infer"][]> {
		const device = this.device!;
		const source = this.gpuBuffer!;
		const info = this.info!;
		const codec = this.codec!;
		const index = options.index ?? 0;
		const count = options.count ?? (info.count - index);
		if (index + count > info.count) {
			throw new RangeError(
				`Readback range [${index}, ${index + count}) exceeds count ${info.count}.`,
			);
		}
		const byteSize = count * info.physicalStride;
		if (!this.staging || this.staging.size < byteSize) {
			this.staging?.destroy();
			this.staging = device.createBuffer({
				label: `${this.descriptor.label ?? info.typeName}-readback`,
				size: byteSize,
				usage: GPU_BUFFER_USAGE.MAP_READ | GPU_BUFFER_USAGE.COPY_DST,
			});
		}

		const encoder = device.createCommandEncoder({
			label: `${this.descriptor.label ?? info.typeName}-readback`,
		});
		encoder.copyBufferToBuffer(
			source,
			index * info.physicalStride,
			this.staging,
			0,
			byteSize,
		);
		device.queue.submit([encoder.finish()]);

		await this.staging.mapAsync(GPU_MAP_MODE.READ, 0, byteSize);
		try {
			// A copy: byte arrays decode to views of this memory, and unmap() detaches the mapped range.
			const view = new DataView(this.staging.getMappedRange(0, byteSize).slice(0));
			if (count === 1) return codec.deserialize(view, 0) as T["infer"];
			const result: T["infer"][] = [];
			for (let i = 0; i < count; i++) {
				result.push(
					codec.deserialize(view, i * info.physicalStride) as T["infer"],
				);
			}
			return result;
		} finally {
			this.staging.unmap();
		}
	}

	_destroy(): void {
		if (!this.descriptor.buffer) this.gpuBuffer?.destroy();
		this.staging?.destroy();
		this.gpuBuffer = undefined;
		this.staging = undefined;
		this.device = undefined;
		this.info = undefined;
		this.codec = undefined;
	}
}
