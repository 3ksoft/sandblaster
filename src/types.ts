import type { PopSchemaSettingsPartial, TypePlan } from "@schema-pop/schema";
import type { Type } from "arktype";

export type ArkType<$ = any> = Type<any, $>;

export type SandblasterCodecMode = "jit" | "interpreted";

export type SandblasterState =
	| "defining"
	| "compiling"
	| "ready"
	| "destroyed";

export type WorkgroupSize =
	| GPUSize32
	| readonly [
		x: GPUSize32,
		y?: GPUSize32,
		z?: GPUSize32,
	];

export interface SandblasterOptions extends GPUObjectDescriptorBase {
	schema?: PopSchemaSettingsPartial;
	/** Runtime buffer codec. JIT is faster; interpreted works with strict CSP. */
	codec?: SandblasterCodecMode;
}

export type SandblasterBufferDescriptor<T extends ArkType> = Omit<
	GPUBufferDescriptor,
	"size" | "usage"
> & {
	/** Use an existing GPU buffer instead of allocating one during compile(). */
	buffer?: GPUBuffer;
	/** Minimum byte size. The inferred physical size is used when omitted. */
	size?: GPUSize64;
	/** Additional usages. Required usages are inferred from shader uses. */
	usage?: GPUBufferUsageFlags;
	/** Number of physical records stored in the buffer. Defaults to 1. */
	count?: GPUSize32;
	/** Initial value. For count > 1 this is an array of records. */
	value?: T["inferIn"] | readonly T["inferIn"][];
	/** Add COPY_SRC and enable readback(). */
	readback?: boolean;
};

export interface BufferResource<T extends ArkType = ArkType> {
	readonly kind: "buffer";
	readonly type: T;
	readonly descriptor: SandblasterBufferDescriptor<T>;
	readonly ready: boolean;
	readonly gpu: GPUBuffer;
	write(value: T["inferIn"], options?: BufferWriteOptions): void;
	readback(options?: BufferReadbackOptions): Promise<T["infer"] | T["infer"][] | null>;
}

export interface BufferWriteOptions {
	index?: GPUSize32;
}

export interface BufferReadbackOptions {
	index?: GPUSize32;
	count?: GPUSize32;
	/** Drop the request instead of waiting if this resource is already mapping. */
	dropIfBusy?: boolean;
}

export type AnyBufferResource = BufferResource<ArkType>;

export type ExplicitBufferResourceUse<
	R extends AnyBufferResource = AnyBufferResource,
> = Omit<GPUBufferBinding, "buffer"> & {
	resource: R;
	/** Bind group index. Defaults to 0. */
	group?: GPUIndex32;
	/** GPUBindGroupLayoutEntry.buffer. Defaults to writable storage. */
	buffer?: GPUBufferBindingLayout;
	/** WGSL view of the record. Packed uses codec words; native uses the schema struct. */
	representation?: "packed" | "native";
};

export type BufferResourceUse<
	R extends AnyBufferResource = AnyBufferResource,
> = R | ExplicitBufferResourceUse<R>;

export type ShaderResources = Record<string, BufferResourceUse>;

export type SandblasterComputeStage<
	P extends ArkType | undefined,
> = Omit<GPUProgrammableStage, "module"> & {
	params?: P;
	workgroupSize: WorkgroupSize;
	/** Body of the generated compute entry point. */
	code: string;
};

export type SandblasterComputePipelineDescriptor<
	P extends ArkType | undefined,
	R extends ShaderResources,
> = Omit<GPUComputePipelineDescriptor, "layout" | "compute"> & {
	resources?: R;
	/** Additional schema types referenced by shader code or includes. */
	types?: readonly ArkType[];
	/** Additional schema types requiring generated WGSL pack/unpack helpers. */
	codecs?: readonly ArkType[];
	/** Shared WGSL declarations inserted before the generated entry point. */
	includes?: readonly string[];
	compute: SandblasterComputeStage<P>;
};

export interface ComputeHandle<
	P extends ArkType | undefined = ArkType | undefined,
	R extends ShaderResources = ShaderResources,
> {
	readonly kind: "compute";
	readonly descriptor: SandblasterComputePipelineDescriptor<P, R>;
	readonly ready: boolean;
	readonly source: string;
	readonly pipeline: GPUComputePipeline;
	readonly manifest: LinkedComputeProgramManifest;
}

export type AnyComputeHandle = ComputeHandle<any, any>;

export type SandblasterVertexStage<
	P extends ArkType | undefined,
	O extends ArkType | undefined,
> = Omit<GPUVertexState, "module"> & {
	params?: P;
	returns?: O;
	/** Body of the generated vertex entry point. When returns is present, `out` is predeclared and returned automatically. */
	code: string;
};

export type SandblasterFragmentStage<
	P extends ArkType | undefined,
	O extends ArkType | undefined,
> = Omit<GPUFragmentState, "module"> & {
	params?: P;
	returns?: O;
	/** Body of the generated fragment entry point. When returns is present, `out` is predeclared and returned automatically. */
	code: string;
};

export type SandblasterRenderPipelineDescriptor<
	VP extends ArkType | undefined,
	VO extends ArkType | undefined,
	FP extends ArkType | undefined,
	FO extends ArkType | undefined,
	R extends ShaderResources,
> = Omit<GPURenderPipelineDescriptor, "layout" | "vertex" | "fragment"> & {
	resources?: R;
	/** Additional schema types referenced by shader code. */
	types?: readonly ArkType[];
	/** Additional schema types requiring generated WGSL pack/unpack helpers. */
	codecs?: readonly ArkType[];
	vertex: SandblasterVertexStage<VP, VO>;
	fragment?: SandblasterFragmentStage<FP, FO>;
};

export interface RenderHandle<
	VP extends ArkType | undefined = ArkType | undefined,
	VO extends ArkType | undefined = ArkType | undefined,
	FP extends ArkType | undefined = ArkType | undefined,
	FO extends ArkType | undefined = ArkType | undefined,
	R extends ShaderResources = ShaderResources,
> {
	readonly kind: "render";
	readonly descriptor: SandblasterRenderPipelineDescriptor<VP, VO, FP, FO, R>;
	readonly ready: boolean;
	readonly source: string;
	readonly pipeline: GPURenderPipeline;
	readonly manifest: LinkedRenderProgramManifest;
}

export type AnyRenderHandle = RenderHandle<any, any, any, any, any>;
export type AnyProgramHandle = AnyComputeHandle | AnyRenderHandle;

export interface SandblasterCompileDescriptor extends GPUDeviceDescriptor {
	adapter?: GPURequestAdapterOptions;
	device?: GPUDevice;
	autoPack?: boolean;
	schema?: PopSchemaSettingsPartial;
	codec?: SandblasterCodecMode;
}

export interface LinkedBindingManifest {
	name: string;
	resourceId: number;
	resourceType: string;
	group: GPUIndex32;
	binding: GPUIndex32;
	buffer: GPUBufferBindingLayout;
	resourceBinding?: Omit<GPUBufferBinding, "buffer">;
	wgslType: string;
	representation: "packed" | "native";
	visibility: GPUShaderStageFlags;
}

export interface LinkedComputeProgramManifest {
	kind: "compute";
	id: number;
	label: string;
	entryPoint: string;
	workgroupSize: readonly [number, number, number];
	bindings: readonly LinkedBindingManifest[];
	groups: readonly GPUIndex32[];
	typeRoots: readonly string[];
}

export interface LinkedRenderStageManifest {
	entryPoint: string;
	outputStruct?: string;
}

export interface LinkedRenderProgramManifest {
	kind: "render";
	id: number;
	label: string;
	vertex: LinkedRenderStageManifest;
	fragment?: LinkedRenderStageManifest;
	bindings: readonly LinkedBindingManifest[];
	groups: readonly GPUIndex32[];
	typeRoots: readonly string[];
}

export interface LinkedComputeProgram {
	kind: "compute";
	handle: AnyComputeHandle;
	manifest: LinkedComputeProgramManifest;
	source: string;
	plan: import("@schema-pop/schema").LayoutPlan | null;
}

export interface LinkedRenderProgram {
	kind: "render";
	handle: AnyRenderHandle;
	manifest: LinkedRenderProgramManifest;
	source: string;
	plan: import("@schema-pop/schema").LayoutPlan | null;
}

export type LinkedProgram = LinkedComputeProgram | LinkedRenderProgram;

export interface SandblasterLinkResult {
	programs: readonly LinkedProgram[];
}

export type ComputeDispatch =
	| { items: GPUSize32 }
	| {
		workgroups: readonly [
			GPUSize32,
			GPUSize32?,
			GPUSize32?,
		];
	}
	| {
		indirectBuffer: AnyBufferResource;
		indirectOffset?: GPUSize64;
	};

export interface ComputePassRunner {
	run(program: AnyComputeHandle, dispatch: ComputeDispatch): void;
}

export interface RenderPassRunner {
	readonly gpu: GPURenderPassEncoder;
	setPipeline(program: AnyRenderHandle): void;
	setVertexBuffer(
		slot: GPUIndex32,
		buffer: GPUBuffer | null | undefined,
		offset?: GPUSize64,
		size?: GPUSize64,
	): void;
	setIndexBuffer(
		buffer: GPUBuffer,
		indexFormat: GPUIndexFormat,
		offset?: GPUSize64,
		size?: GPUSize64,
	): void;
	draw(
		vertexCount: GPUSize32,
		instanceCount?: GPUSize32,
		firstVertex?: GPUSize32,
		firstInstance?: GPUSize32,
	): void;
	drawIndexed(
		indexCount: GPUSize32,
		instanceCount?: GPUSize32,
		firstIndex?: GPUSize32,
		baseVertex?: GPUSignedOffset32,
		firstInstance?: GPUSize32,
	): void;
	drawIndirect(indirectBuffer: GPUBuffer, indirectOffset: GPUSize64): void;
	drawIndexedIndirect(indirectBuffer: GPUBuffer, indirectOffset: GPUSize64): void;
}

export interface SandblasterCommandEncoder {
	readonly gpu: GPUCommandEncoder;
	render(
		descriptor: GPURenderPassDescriptor,
		callback: (pass: RenderPassRunner) => void,
	): void;
}

export interface CompiledBufferInfo {
	resourceId: number;
	typeName: string;
	typePlan: TypePlan;
	count: number;
	physicalStride: number;
	byteSize: number;
	usage: GPUBufferUsageFlags;
}
