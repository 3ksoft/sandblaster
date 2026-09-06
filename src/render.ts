import type {
	ArkType,
	LinkedRenderProgramManifest,
	RenderHandle,
	SandblasterRenderPipelineDescriptor,
	ShaderResources,
} from "./types";

export class RenderHandleImpl<
	VP extends ArkType | undefined,
	VO extends ArkType | undefined,
	FP extends ArkType | undefined,
	FO extends ArkType | undefined,
	R extends ShaderResources,
> implements RenderHandle<VP, VO, FP, FO, R> {
	readonly kind = "render" as const;
	private compiledPipeline: GPURenderPipeline | undefined;
	private linkedSource: string | undefined;
	private linkedManifest: LinkedRenderProgramManifest | undefined;
	private bindGroups = new Map<number, GPUBindGroup>();
	private bindGroupLayouts = new Map<number, GPUBindGroupLayout>();

	constructor(
		readonly id: number,
		/** Undefined for programs rebuilt from a linked artifact. */
		readonly descriptor: SandblasterRenderPipelineDescriptor<VP, VO, FP, FO, R> | undefined,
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

	get manifest(): LinkedRenderProgramManifest {
		if (!this.linkedManifest) {
			throw new Error("Shader manifest is not available before link() or compile().");
		}
		return this.linkedManifest;
	}

	get pipeline(): GPURenderPipeline {
		if (!this.compiledPipeline) {
			throw new Error("Render pipeline is not available before engine.compile().");
		}
		return this.compiledPipeline;
	}

	_link(source: string, manifest: LinkedRenderProgramManifest): void {
		this.linkedSource = source;
		this.linkedManifest = manifest;
	}

	_compile(
		pipeline: GPURenderPipeline,
		bindGroups: Map<number, GPUBindGroup>,
		bindGroupLayouts: Map<number, GPUBindGroupLayout>,
	): void {
		this.compiledPipeline = pipeline;
		this.bindGroups = bindGroups;
		this.bindGroupLayouts = bindGroupLayouts;
	}

	_getBindGroups(): ReadonlyMap<number, GPUBindGroup> {
		return this.bindGroups;
	}

	_getBindGroupLayout(group: number): GPUBindGroupLayout | undefined {
		return this.bindGroupLayouts.get(group);
	}

	_rebind(bindGroups: Map<number, GPUBindGroup>): void {
		this.bindGroups = bindGroups;
	}

	_destroy(): void {
		this.compiledPipeline = undefined;
		this.bindGroups.clear();
		this.bindGroupLayouts.clear();
	}
}
