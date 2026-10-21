import type {
	ArkType,
	ComputeHandle,
	LinkedComputeProgramManifest,
	SandblasterComputePipelineDescriptor,
	ShaderResources,
} from "./types";

/** Key of the cached bind group in an override cache node (ComputeHandleImpl._overrideRoot). */
export const OVERRIDE_LEAF = Symbol("override-leaf");

export class ComputeHandleImpl<
	P extends ArkType | undefined,
	R extends ShaderResources,
> implements ComputeHandle<P, R> {
	readonly kind = "compute" as const;
	private compiledPipeline: GPUComputePipeline | undefined;
	private linkedSource: string | undefined;
	private linkedManifest: LinkedComputeProgramManifest | undefined;
	private bindGroups = new Map<number, GPUBindGroup>();
	private bindGroupLayouts = new Map<number, GPUBindGroupLayout>();
	private readonly overrideBindGroups = new Map<number, Map<unknown, unknown>>();

	constructor(
		readonly id: number,
		/** Undefined for programs rebuilt from a linked artifact. */
		readonly descriptor: SandblasterComputePipelineDescriptor<P, R> | undefined,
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
		bindGroupLayouts: Map<number, GPUBindGroupLayout>,
	): void {
		this.compiledPipeline = pipeline;
		this.bindGroups = bindGroups;
		this.bindGroupLayouts = bindGroupLayouts;
		this.overrideBindGroups.clear();
	}

	_getBindGroups(): ReadonlyMap<number, GPUBindGroup> {
		return this.bindGroups;
	}

	_getBindGroupLayout(group: number): GPUBindGroupLayout | undefined {
		return this.bindGroupLayouts.get(group);
	}

	/**
	 * Root of the override bind-group cache for one group: nested Maps keyed by each binding's
	 * buffer, offset and size in binding order, the bind group stored under OVERRIDE_LEAF. A
	 * dispatch walks it without building a string key or allocating anything.
	 */
	_overrideRoot(group: number): Map<unknown, unknown> {
		let root = this.overrideBindGroups.get(group);
		if (!root) {
			root = new Map();
			this.overrideBindGroups.set(group, root);
		}
		return root;
	}

	_rebind(bindGroups: Map<number, GPUBindGroup>): void {
		this.bindGroups = bindGroups;
		this.overrideBindGroups.clear();
	}

	_destroy(): void {
		this.compiledPipeline = undefined;
		this.bindGroups.clear();
		this.bindGroupLayouts.clear();
		this.overrideBindGroups.clear();
	}
}
