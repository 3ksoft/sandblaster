import type { PopSchemaSettingsPartial, TypePlan } from "@schema-pop/schema";
import type { Type } from "arktype";

export type ArkType<$ = any> = Type<any, $>;

export type SandblasterCodecMode = "jit" | "interpreted";

/** Physical WGSL memory format of a buffer. 'packed' triggers schema-pop bitpacking. */
export type BufferRepresentation = "packed" | "native";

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
	/** Legacy opt-in: treat every buffer as packed unless overridden per-buffer. */
	autoPack?: boolean;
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
	/**
	 * Physical WGSL memory format. Defaults to 'native' (struct layout);
	 * 'packed' opts into schema-pop bitpacking.
	 */
	representation?: BufferRepresentation;
};

export interface BufferResource<T extends ArkType = ArkType> {
	readonly kind: "buffer";
	readonly type: T;
	readonly descriptor: SandblasterBufferDescriptor<T>;
	/** Physical memory format this buffer was defined with. Defaults to 'native'. */
	readonly representation: BufferRepresentation;
	readonly ready: boolean;
	readonly gpu: GPUBuffer;
	readonly compiledInfo: CompiledBufferInfo;
	/** Encode one logical record into caller-owned staging memory without submitting it. */
	encodeInto(value: T["inferIn"], view: DataView, offset?: number): void;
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
	/** Shared WGSL declarations inserted before the generated entry points. */
	includes?: readonly string[];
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

/** Normalized copy of a GPUCompilationMessage; also used for non-WGSL failures. */
export interface ShaderDiagnostic {
	type: "error" | "warning" | "info";
	message: string;
	lineNum?: number;
	linePos?: number;
	offset?: number;
	length?: number;
}

/**
 * Phase in which a program failed to compile. Fatal failures (device
 * acquisition, linking, buffer materialization) still throw from compile();
 * only per-program failures appear in the aggregated report.
 */
export type CompileFailurePhase = "wgsl" | "validate" | "pipeline";

export type ProgramCompileResult =
	| {
		status: "compiled";
		id: number;
		kind: "compute" | "render";
		label: string;
		/** Everything getCompilationInfo() reported, including warnings. */
		diagnostics: readonly ShaderDiagnostic[];
	}
	| {
		status: "failed";
		id: number;
		kind: "compute" | "render";
		label: string;
		phase: CompileFailurePhase;
		/** The WGSL source that failed, for diagnosis without re-running. */
		source: string;
		/** Every error diagnostic that caused the failure. */
		errors: readonly ShaderDiagnostic[];
	};

export type SandblasterCompileStatus = "ok" | "partial" | "failed";

export interface SandblasterCompileResult {
	/** ok: every program compiled; partial: some compiled; failed: none compiled. */
	status: SandblasterCompileStatus;
	/** Number of defined programs. */
	total: number;
	/** Programs compiled successfully. */
	ok: number;
	/** Programs that failed to compile. */
	failed: number;
	/** One entry per defined program, in definition order. */
	programs: readonly ProgramCompileResult[];
	/** Wall time the compile pass took, in milliseconds. */
	elapsedMs: number;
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
	representation: BufferRepresentation;
	visibility: GPUShaderStageFlags;
}

/** Fully lowered physical layout for one runtime buffer. */
export interface LinkedBufferArtifact {
	kind: "buffer";
	resourceId: number;
	typeName: string;
	representation: BufferRepresentation;
	count: number;
	plan: import("@schema-pop/schema").LayoutPlan;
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

/** Serializable compute pipeline state needed after WGSL linking. */
export interface LinkedComputePipelineState {
	label?: string;
	constants?: Record<string, GPUPipelineConstantValue>;
}

export type LinkedVertexBufferLayout = Omit<GPUVertexBufferLayout, "attributes"> & {
	attributes: GPUVertexAttribute[];
};

/** Serializable render pipeline state needed after WGSL linking. */
export interface LinkedRenderPipelineState {
	label?: string;
	vertex: {
		constants?: Record<string, GPUPipelineConstantValue>;
		buffers?: (LinkedVertexBufferLayout | null)[];
	};
	fragment?: {
		constants?: Record<string, GPUPipelineConstantValue>;
		targets: (GPUColorTargetState | null)[];
	};
	primitive?: GPUPrimitiveState;
	depthStencil?: GPUDepthStencilState;
	multisample?: GPUMultisampleState;
}

/** Runtime-independent linked compute program stored in an AOT artifact. */
export interface LinkedComputeProgramArtifact {
	kind: "compute";
	label: string;
	manifest: LinkedComputeProgramManifest;
	source: string;
	pipeline: LinkedComputePipelineState;
}

/** Runtime-independent linked render program stored in an AOT artifact. */
export interface LinkedRenderProgramArtifact {
	kind: "render";
	label: string;
	manifest: LinkedRenderProgramManifest;
	source: string;
	pipeline: LinkedRenderPipelineState;
}

export type LinkedProgramArtifact =
	| LinkedComputeProgramArtifact
	| LinkedRenderProgramArtifact;

export interface LinkedComputeProgram extends LinkedComputeProgramArtifact {
	handle: AnyComputeHandle;
	plan: import("@schema-pop/schema").LayoutPlan | null;
	/**
	 * Surgical scope that produced this program's type declarations: plan key
	 * → resolved ArkType instance. Inspect it with schema-pop's fromModule()
	 * to see the extracted PopSchema before analysis.
	 */
	module: Record<string, unknown>;
}

export interface LinkedRenderProgram extends LinkedRenderProgramArtifact {
	handle: AnyRenderHandle;
	plan: import("@schema-pop/schema").LayoutPlan | null;
	/**
	 * Surgical scope that produced this program's type declarations: plan key
	 * → resolved ArkType instance. Inspect it with schema-pop's fromModule()
	 * to see the extracted PopSchema before analysis.
	 */
	module: Record<string, unknown>;
}

export type LinkedProgram = LinkedComputeProgram | LinkedRenderProgram;

export interface SandblasterLinkResult {
	buffers: readonly LinkedBufferArtifact[];
	programs: readonly LinkedProgram[];
}

/** Stable JSON boundary between build-time linking and runtime compilation. */
export interface SandblasterArtifact {
	format: "sandblaster";
	version: 1;
	buffers: readonly LinkedBufferArtifact[];
	programs: readonly LinkedProgramArtifact[];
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

export type RuntimeBufferBinding =
	| GPUBuffer
	| AnyBufferResource
	| GPUBufferBinding;

export type ComputeRunResourceOverrides<R extends ShaderResources> = Partial<
	Record<Extract<keyof R, string>, RuntimeBufferBinding>
>;

export type ComputeRunDynamicOffsets<R extends ShaderResources> = Partial<
	Record<Extract<keyof R, string>, GPUBufferDynamicOffset>
>;

export interface ComputeRunOptions<R extends ShaderResources = ShaderResources> {
	/**
	 * Per-dispatch buffer overrides keyed by the resource name declared on the
	 * compute program. Bind groups are cached by the concrete GPUBuffer
	 * identities and binding ranges, so repeated tensor pages do not allocate a
	 * new GPUBindGroup every dispatch.
	 */
	resources?: ComputeRunResourceOverrides<R>;
	/**
	 * Dynamic buffer offsets keyed by resource name. Only bindings declared
	 * with `buffer.hasDynamicOffset: true` accept an offset. Omitted dynamic
	 * bindings use offset 0.
	 */
	dynamicOffsets?: ComputeRunDynamicOffsets<R>;
}

export interface ComputePassRunner {
	readonly gpu: GPUComputePassEncoder;
	run<
		P extends ArkType | undefined,
		R extends ShaderResources,
	>(
		program: ComputeHandle<P, R>,
		dispatch: ComputeDispatch,
		options?: ComputeRunOptions<R>,
	): void;
}

export interface RenderPassRunner {
	readonly gpu: GPURenderPassEncoder;
	setPipeline(program: AnyRenderHandle): void;
	setVertexBuffer(
		slot: GPUIndex32,
		buffer: GPUBuffer | null,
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
	compute(
		descriptor: GPUComputePassDescriptor,
		callback: (pass: ComputePassRunner) => void,
	): void;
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
