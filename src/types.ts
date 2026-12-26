import type { PopSchemaSettingsPartial, TypePlan } from "@schema-pop/schema";
import type { Type } from "arktype";

export type ArkType<$ = any> = Type<any, $>;

export type SandblasterCodecMode = "jit" | "interpreted";

/**
 * Binary codec for one schema type.
 *
 * Deliberately the exact shape schema-pop's `exportPlan(plan, "ts:codec")`
 * emits, so a build-time generated module can be handed straight to the engine:
 *
 * ```ts
 * import { serializeValue, deserializeValue } from "./codec.generated";
 * codecs: { Value: { serialize: serializeValue, deserialize: deserializeValue } }
 * ```
 *
 * Supplying codecs is what makes a fully static build possible: the engine then
 * never derives one from a LayoutPlan, so neither the JIT codec (`new Function`)
 * nor the interpreted one is reached at runtime.
 */
export interface TypeCodec<T = any> {
	serialize(value: T, view: DataView, offset: number): void;
	deserialize(view: DataView, offset: number, outObj?: any): T;
}

/** Generated codecs keyed by schema type name, as it appears in the artifact. */
export type TypeCodecs = Readonly<Record<string, TypeCodec>>;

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

/**
 * Limits to hold linked programs to, regardless of the device at hand. Names and meanings follow
 * `GPUSupportedLimits`, except for `maxStructMemberOffset`. A limit left out is not checked.
 */
export interface LinkLimits {
	/**
	 * Every member of a struct in a storage buffer has to start before this byte. Not a WebGPU
	 * limit: Adreno 610 reads members from byte 32768 on at the wrong address.
	 */
	maxStructMemberOffset?: number;
	maxStorageBuffersPerShaderStage?: number;
	maxStorageBuffersInVertexStage?: number;
	maxStorageBuffersInFragmentStage?: number;
	maxComputeInvocationsPerWorkgroup?: number;
	/**
	 * Require bind group indices of every linked program to be contiguous starting at 0
	 * (`[0, 1, ..., k-1]` with no gaps). Not a WebGPU limit: Adreno 610 returns the wrong
	 * `arrayLength()` for a storage buffer bound after a skipped `@group` index when a
	 * prior pass in the same command encoder bound that skipped group.
	 */
	denseBindGroups?: boolean;
}

export interface SandblasterOptions extends GPUObjectDescriptorBase {
	schema?: PopSchemaSettingsPartial;
	/** Checked by link(), which lists everything over a limit in one error. */
	limits?: LinkLimits;
	/**
	 * Compact each program's bind group indices to `0..k-1` in ascending order,
	 * preserving group separation and per-group binding order while eliminating
	 * empty gaps (`[0, 2, 3]` -> `[0, 1, 2]`, `[1]` -> `[0]`).
	 */
	compactGroups?: boolean;
	/** Runtime buffer codec. JIT is faster; interpreted works with strict CSP. */
	codec?: SandblasterCodecMode;
	/**
	 * Build-time generated codecs, keyed by schema type name. A type covered
	 * here is never derived from its LayoutPlan at runtime.
	 */
	codecs?: TypeCodecs;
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
	/**
	 * Byte layout of the records, independent of how the buffer is DECLARED in
	 * WGSL. Defaults to `representation === "packed"`, which is right whenever
	 * the engine owns the memory. Set it explicitly for a buffer whose bytes are
	 * written by someone else: a native struct binding can still address memory
	 * that was laid out with bitpacking, and the two must agree or the inferred
	 * size diverges from the real one.
	 */
	autoPack?: boolean;
};

export interface BufferResource<T extends ArkType = ArkType> {
	readonly kind: "buffer";
	/**
	 * The ArkType this buffer was defined with. Undefined on resources created
	 * by `Sandblaster.fromArtifact()`, where the physical layout comes from the
	 * artifact and no schema is parsed at runtime.
	 */
	readonly type: T | undefined;
	/**
	 * Runtime descriptor. Artifact-created resources carry only the runtime-only
	 * fields (label, value, readback, external buffer, ...); everything physical
	 * comes from the artifact.
	 */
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

export type SandblasterTextureDescriptor = Omit<GPUTextureDescriptor, "usage"> & {
	/** Adopt an existing texture instead of allocating one during compile(). */
	texture?: GPUTexture;
	/** Additional usages. Shader binding usages are inferred from program uses. */
	usage?: GPUTextureUsageFlags;
};

export interface TextureResource {
	readonly kind: "texture";
	readonly descriptor: SandblasterTextureDescriptor;
	readonly ready: boolean;
	readonly gpu: GPUTexture;
	createView(descriptor?: GPUTextureViewDescriptor): GPUTextureView;
	/** Recreate an engine-owned texture at a new size. Call engine.rebindResources() afterwards. */
	resize(size: GPUExtent3D): void;
	/**
	 * Point an adopted texture at the replacement its owner created — e.g. a
	 * render target recreated at a new canvas size. The format must match.
	 * Call engine.rebindResources() afterwards, as after resize().
	 */
	adopt(texture: GPUTexture): void;
}

export type AnyTextureResource = TextureResource;

export type SandblasterSamplerDescriptor = GPUSamplerDescriptor & {
	/** Adopt an existing sampler instead of allocating one during compile(). */
	sampler?: GPUSampler;
};

export interface SamplerResource {
	readonly kind: "sampler";
	readonly descriptor: SandblasterSamplerDescriptor;
	readonly ready: boolean;
	readonly gpu: GPUSampler;
}

export type AnySamplerResource = SamplerResource;

/**
 * A buffer resource whose record type is supplied by the caller rather than
 * inferred from an ArkType.
 *
 * Artifacts cannot carry type parameters, so `fromArtifact()` produces untyped
 * resources. Generating the matching types at build time with
 * schema-pop's `exportPlan(plan, "ts:exports")` restores them:
 *
 * ```ts
 * import type { Particle } from "./schema.generated";
 * const particles = engine.resource<Particle>("particles");
 * particles.write({ position: [0, 0], velocity: [1, 0] });   // checked
 * ```
 */
export interface TypedBufferResource<V = any>
	extends Omit<BufferResource<ArkType>, "encodeInto" | "write" | "readback"> {
	encodeInto(value: V, view: DataView, offset?: number): void;
	write(value: V, options?: BufferWriteOptions): void;
	readback(options?: BufferReadbackOptions): Promise<V | V[] | null>;
}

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

export type TextureBindingLayout = GPUTextureBindingLayout | {
	storageTexture: GPUStorageTextureBindingLayout;
};

export interface ExplicitTextureResourceUse<
	R extends AnyTextureResource = AnyTextureResource,
> {
	resource: R;
	/** Bind group index. Defaults to 0. */
	group?: GPUIndex32;
	/** Sampled texture layout, or `{ storageTexture: ... }` for a storage texture. */
	texture?: TextureBindingLayout;
	/** View created from the texture for this binding. */
	view?: GPUTextureViewDescriptor;
}

export type TextureResourceUse<
	R extends AnyTextureResource = AnyTextureResource,
> = R | ExplicitTextureResourceUse<R>;

export interface ExplicitSamplerResourceUse<
	R extends AnySamplerResource = AnySamplerResource,
> {
	resource: R;
	/** Bind group index. Defaults to 0. */
	group?: GPUIndex32;
	/** GPUBindGroupLayoutEntry.sampler. Defaults to filtering. */
	sampler?: GPUSamplerBindingLayout;
}

export type SamplerResourceUse<
	R extends AnySamplerResource = AnySamplerResource,
> = R | ExplicitSamplerResourceUse<R>;

export type ShaderResourceUse = BufferResourceUse | TextureResourceUse | SamplerResourceUse;
export type ShaderResources = Record<string, ShaderResourceUse>;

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
	/**
	 * The descriptor this program was defined with. Undefined on programs
	 * created by `Sandblaster.fromArtifact()`, which are driven entirely by the
	 * linked manifest.
	 */
	readonly descriptor: SandblasterComputePipelineDescriptor<P, R> | undefined;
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

/**
 * Color target whose `format` may be left out. A target without a format is
 * the canvas: `compile()` fills in `canvasFormat` (by default the preferred
 * canvas format of this machine), so artifacts stay machine-independent.
 */
export type SandblasterColorTarget = Omit<GPUColorTargetState, "format"> & {
	format?: GPUTextureFormat;
};

export type SandblasterFragmentStage<
	P extends ArkType | undefined,
	O extends ArkType | undefined,
> = Omit<GPUFragmentState, "module" | "targets"> & {
	targets: Iterable<SandblasterColorTarget | null>;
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
	/** Undefined on programs created by `Sandblaster.fromArtifact()`. */
	readonly descriptor: SandblasterRenderPipelineDescriptor<VP, VO, FP, FO, R> | undefined;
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
	/**
	 * Format for color targets declared without one. Defaults to
	 * `navigator.gpu.getPreferredCanvasFormat()`; configure the canvas context
	 * with `engine.canvasFormat` so both agree.
	 */
	canvasFormat?: GPUTextureFormat;
	autoPack?: boolean;
	schema?: PopSchemaSettingsPartial;
	codec?: SandblasterCodecMode;
	/** Overrides the engine-level generated codecs for this compile. */
	codecs?: TypeCodecs;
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
	/** Missing means `buffer` for artifacts produced before non-buffer resources existed. */
	kind?: "buffer" | "texture" | "sampler";
	name: string;
	resourceId: number;
	group: GPUIndex32;
	binding: GPUIndex32;
	resourceType?: string;
	buffer?: GPUBufferBindingLayout;
	resourceBinding?: Omit<GPUBufferBinding, "buffer">;
	texture?: GPUTextureBindingLayout;
	storageTexture?: GPUStorageTextureBindingLayout;
	textureView?: GPUTextureViewDescriptor;
	sampler?: GPUSamplerBindingLayout;
	wgslType?: string;
	representation?: BufferRepresentation;
	visibility: GPUShaderStageFlags;
}

/** Fully lowered physical layout for one runtime buffer. */
export interface LinkedBufferArtifact {
	kind: "buffer";
	resourceId: number;
	/**
	 * Descriptor label at link time, when one was given. Purely an addressing
	 * aid: `fromArtifact()` resolves resources by it. Absent in artifacts
	 * produced before labels were recorded.
	 */
	label?: string;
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
		/** A target without `format` renders to the canvas; see SandblasterColorTarget. */
		targets: (SandblasterColorTarget | null)[];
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

/**
 * Tekstura odtwarzalna z artefaktu.
 *
 * `descriptor` jest tym samym obiektem co przy `engine.texture()`, minus pole
 * `texture` — żywy GPUTexture nie przechodzi przez JSON i jest z definicji runtime'owy.
 * Rozmiar bywa placeholderem: cele renderu zależne od canvasu tworzy się w rozmiarze
 * 1×1 i woła `resize()` po compile.
 */
export interface LinkedTextureArtifact {
	kind: "texture";
	resourceId: number;
	label?: string;
	descriptor: Omit<SandblasterTextureDescriptor, "texture">;
}

/** Sampler odtwarzalny z artefaktu; `sampler` (żywy GPUSampler) nie jest serializowany. */
export interface LinkedSamplerArtifact {
	kind: "sampler";
	resourceId: number;
	label?: string;
	descriptor: Omit<SandblasterSamplerDescriptor, "sampler">;
}

export interface SandblasterLinkResult {
	buffers: readonly LinkedBufferArtifact[];
	textures: readonly LinkedTextureArtifact[];
	samplers: readonly LinkedSamplerArtifact[];
	programs: readonly LinkedProgram[];
}

/**
 * Per-buffer fields an artifact cannot carry, supplied when rebuilding an
 * engine from one.
 *
 * Everything physical — type name, representation, record count, layout plan —
 * comes from the artifact and cannot be overridden here; these are the runtime
 * decisions that were deliberately left out of serialization.
 */
export type ArtifactBufferOptions = Pick<
	SandblasterBufferDescriptor<ArkType>,
	"label" | "size" | "usage" | "buffer" | "mappedAtCreation" | "readback" | "value"
>;

export interface SandblasterFromArtifactOptions extends SandblasterOptions {
	/**
	 * Runtime-only buffer fields, keyed by the artifact buffer's `label` or by
	 * its numeric `resourceId` as a string. An unknown key is an error rather
	 * than a silent no-op.
	 */
	buffers?: Readonly<Record<string, ArtifactBufferOptions>>;
}

/** Stable JSON boundary between build-time linking and runtime compilation. */
export interface SandblasterArtifact {
	format: "sandblaster";
	version: 1;
	buffers: readonly LinkedBufferArtifact[];
	/** Opcjonalne: artefakty sprzed obsługi tekstur nadal się ładują. */
	textures?: readonly LinkedTextureArtifact[];
	samplers?: readonly LinkedSamplerArtifact[];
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
