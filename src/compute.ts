import type {
	ArkType,
	ComputeHandle,
	LinkedComputeProgramManifest,
	SandblasterComputePipelineDescriptor,
	ShaderResources,
} from "./types";

export class ComputeHandleImpl<
	P extends ArkType | undefined,
	R extends ShaderResources,
> implements ComputeHandle<P, R> {
	readonly kind = "compute" as const;
	private compiledPipeline: GPUComputePipeline | undefined;
	private linkedSource: string | undefined;
	private linkedManifest: LinkedComputeProgramManifest | undefined;
	private bindGroups = new Map<number, GPUBindGroup>();

	constructor(
		readonly id: number,
		readonly descriptor: SandblasterComputePipelineDescriptor<P, R>,
	) {}

	get ready(): boolean {
		return !!this.compiledPipeline;
	}

	get source(): string {
		if (!this.linkedSource) {
			throw new Error("Shader source is not available before link() or compile().");
		}
		return this.linkedSource;
	}

	get manifest(): LinkedComputeProgramManifest {
		if (!this.linkedManifest) {
			throw new Error("Shader manifest is not available before link() or compile().");
		}
		return this.linkedManifest;
	}

	get pipeline(): GPUComputePipeline {
		if (!this.compiledPipeline) {
			throw new Error("Compute pipeline is not available before engine.compile().");
		}
		return this.compiledPipeline;
	}

	_link(source: string, manifest: LinkedComputeProgramManifest): void {
		this.linkedSource = source;
		this.linkedManifest = manifest;
	}

	_compile(
		pipeline: GPUComputePipeline,
		bindGroups: Map<number, GPUBindGroup>,
	): void {
		this.compiledPipeline = pipeline;
		this.bindGroups = bindGroups;
	}

	_getBindGroups(): ReadonlyMap<number, GPUBindGroup> {
		return this.bindGroups;
	}

	_destroy(): void {
		this.compiledPipeline = undefined;
		this.bindGroups.clear();
	}
}
