import type { PopSchemaSettingsPartial, TypePlan } from "@schema-pop/schema";
import type { Type } from "arktype";

export type ArkType<$ = any> = Type<any, $>;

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

export interface SandblasterCompileDescriptor extends GPUDeviceDescriptor {
	adapter?: GPURequestAdapterOptions;
	device?: GPUDevice;
	autoPack?: boolean;
	schema?: PopSchemaSettingsPartial;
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

export interface LinkedComputeProgram {
	handle: AnyComputeHandle;
	manifest: LinkedComputeProgramManifest;
	source: string;
	plan: import("@schema-pop/schema").LayoutPlan | null;
}

export interface SandblasterLinkResult {
	programs: readonly LinkedComputeProgram[];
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

export interface CompiledBufferInfo {
	resourceId: number;
	typeName: string;
	typePlan: TypePlan;
	count: number;
	physicalStride: number;
	byteSize: number;
	usage: GPUBufferUsageFlags;
}
