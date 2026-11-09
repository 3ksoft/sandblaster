import type {
	SamplerResource,
	SandblasterSamplerDescriptor,
	SandblasterTextureDescriptor,
	TextureResource,
} from "./types";

export class TextureResourceImpl implements TextureResource {
	readonly kind = "texture" as const;
	private device: GPUDevice | undefined;
	private gpuTexture: GPUTexture | undefined;
	private inferredUsage: GPUTextureUsageFlags = 0;

	constructor(
		readonly id: number,
		readonly descriptor: SandblasterTextureDescriptor,
	) {}

	get ready(): boolean {
		return !!this.gpuTexture;
	}

	get gpu(): GPUTexture {
		if (!this.gpuTexture) {
			throw new Error("GPUTexture is not available before engine.compile().");
		}
		return this.gpuTexture;
	}

	createView(descriptor?: GPUTextureViewDescriptor): GPUTextureView {
		return this.gpu.createView(descriptor);
	}

	_materialize(
		device: GPUDevice,
		texture: GPUTexture,
		inferredUsage: GPUTextureUsageFlags,
	): void {
		this.device = device;
		this.gpuTexture = texture;
		this.inferredUsage = inferredUsage;
	}

	resize(size: GPUExtent3D): void {
		if (!this.device || !this.gpuTexture) {
			throw new Error("Cannot resize a texture before engine.compile().");
		}
		if (this.descriptor.texture) {
			throw new Error("Cannot resize an externally owned texture.");
		}
		const { texture: _external, usage = 0, ...descriptor } = this.descriptor;
		const replacement = this.device.createTexture({
			...descriptor,
			size,
			usage: usage | this.inferredUsage,
		});
		this.gpuTexture.destroy();
		this.gpuTexture = replacement;
	}

	adopt(texture: GPUTexture): void {
		if (!this.device || !this.gpuTexture) {
			throw new Error("Cannot adopt a texture before engine.compile().");
		}
		if (!this.descriptor.texture) {
			throw new Error("Cannot adopt into an engine-owned texture; resize() it instead.");
		}
		if (texture.format !== this.gpuTexture.format) {
			throw new Error(
				`Cannot adopt a ${texture.format} texture in place of ${this.gpuTexture.format}: bind group layouts depend on the format.`,
			);
		}
		this.descriptor.texture = texture;
		this.gpuTexture = texture;
	}

	_destroy(): void {
		if (!this.descriptor.texture) this.gpuTexture?.destroy();
		this.device = undefined;
		this.gpuTexture = undefined;
		this.inferredUsage = 0;
	}
}

export class SamplerResourceImpl implements SamplerResource {
	readonly kind = "sampler" as const;
	private gpuSampler: GPUSampler | undefined;

	constructor(
		readonly id: number,
		readonly descriptor: SandblasterSamplerDescriptor,
	) {}

	get ready(): boolean {
		return !!this.gpuSampler;
	}

	get gpu(): GPUSampler {
		if (!this.gpuSampler) {
			throw new Error("GPUSampler is not available before engine.compile().");
		}
		return this.gpuSampler;
	}

	_materialize(sampler: GPUSampler): void {
		this.gpuSampler = sampler;
	}

	_destroy(): void {
		this.gpuSampler = undefined;
	}
}
