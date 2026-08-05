import {
	createRuntimeCodec,
	createInterpretedCodec,
	SchemaAnalyzer,
} from "@schema-pop/core";
import type {
	LayoutPlan,
	PopSchemaSettingsPartial,
	TypePlan,
} from "@schema-pop/schema";
import type { Scope } from "arktype";
import { buildTypeAliasIndex, resolveNamedType } from "./arktype";
import { ComputeHandleImpl } from "./compute";
import { GPU_BUFFER_USAGE, alignTo } from "./gpu";
import { ShaderLinker } from "./linker";
import { RenderHandleImpl } from "./render";
import { BufferResourceImpl } from "./resource";
import type {
	AnyRenderHandle,
	ArkType,
	BufferResource,
	CompiledBufferInfo,
	ComputeDispatch,
	ComputeHandle,
	ComputePassRunner,
	LinkedBindingManifest,
	LinkedProgram,
	RenderHandle,
	RenderPassRunner,
	SandblasterBufferDescriptor,
	SandblasterCommandEncoder,
	SandblasterCompileDescriptor,
	SandblasterComputePipelineDescriptor,
	SandblasterLinkResult,
	SandblasterOptions,
	SandblasterRenderPipelineDescriptor,
	SandblasterState,
	ShaderResources,
} from "./types";

interface GlobalBufferPlan {
	plan: LayoutPlan;
	codecs: {
		get<T = any>(typeName: string): {
			deserialize(view: DataView, offset?: number, outObj?: unknown): T;
			serialize(value: T, view: DataView, offset?: number): void;
		};
	};
	byName: Map<string, TypePlan>;
}

interface CompiledProgramBindings {
	pipelineLayout: GPUPipelineLayout;
	bindGroups: Map<number, GPUBindGroup>;
	module: GPUShaderModule;
}

export class Sandblaster<$ extends object = object> {
	readonly type: Scope<$>["type"];
	readonly define: Scope<$>["define"];
	private currentState: SandblasterState = "defining";
	private readonly resources: BufferResourceImpl<any>[] = [];
	private readonly computePrograms: ComputeHandleImpl<any, any>[] = [];
	private readonly renderPrograms: RenderHandleImpl<any, any, any, any, any>[] = [];
	private readonly aliases;
	private gpuDevice: GPUDevice | undefined;
	private emptyBindGroupLayout: GPUBindGroupLayout | undefined;
	private nextResourceId = 0;
	private nextProgramId = 0;
	private lastLink: SandblasterLinkResult | undefined;

	private constructor(
		readonly scope: Scope<$>,
		readonly options: SandblasterOptions = {},
	) {
		this.type = scope.type;
		this.define = scope.define;
		this.aliases = buildTypeAliasIndex(scope);
	}

	static create<const $ extends object>(
		scope: Scope<$>,
		options: SandblasterOptions = {},
	): Sandblaster<$> {
		return new Sandblaster(scope, options);
	}

	get state(): SandblasterState {
		return this.currentState;
	}

	get device(): GPUDevice {
		if (!this.gpuDevice) {
			throw new Error("GPUDevice is not available before engine.compile().");
		}
		return this.gpuDevice;
	}

	buffer<const T extends ArkType<$>>(
		type: T,
		descriptor: SandblasterBufferDescriptor<T> = {},
	): BufferResource<T> {
		this.assertDefining("define a buffer");
		const resource = new BufferResourceImpl(
			this.nextResourceId++,
			type,
			descriptor,
		);
		this.resources.push(resource);
		return resource;
	}

	compute<
		const P extends ArkType | undefined = undefined,
		const R extends ShaderResources = {},
	>(
		descriptor: SandblasterComputePipelineDescriptor<P, R>,
	): ComputeHandle<P, R> {
		this.assertDefining("define a compute program");
		const handle = new ComputeHandleImpl(
			this.nextProgramId++,
			descriptor,
		);
		this.computePrograms.push(handle);
		return handle;
	}

	render<
		const VP extends ArkType | undefined = undefined,
		const VO extends ArkType | undefined = undefined,
		const FP extends ArkType | undefined = undefined,
		const FO extends ArkType | undefined = undefined,
		const R extends ShaderResources = {},
	>(
		descriptor: SandblasterRenderPipelineDescriptor<VP, VO, FP, FO, R>,
	): RenderHandle<VP, VO, FP, FO, R> {
		this.assertDefining("define a render program");
		const handle = new RenderHandleImpl(
			this.nextProgramId++,
			descriptor,
		);
		this.renderPrograms.push(handle);
		return handle;
	}

	/** Pure linking phase: no GPUDevice and no allocations. */
	link(options: {
		autoPack?: boolean | undefined;
		schema?: PopSchemaSettingsPartial | undefined;
	} = {}): SandblasterLinkResult {
		if (this.currentState === "destroyed") {
			throw new Error("Cannot link a destroyed Sandblaster instance.");
		}
		const linker = new ShaderLinker(this.scope, this.aliases, {
			schema: {
				...this.options.schema,
				...options.schema,
			},
			...(options.autoPack !== undefined ? { autoPack: options.autoPack } : {}),
		});
		this.lastLink = linker.link(this.computePrograms, this.renderPrograms);
		return this.lastLink;
	}

	async compile(
		descriptor: SandblasterCompileDescriptor = {},
	): Promise<this> {
		this.assertDefining("compile");
		this.currentState = "compiling";
		const {
			adapter: adapterOptions,
			device: suppliedDevice,
			autoPack,
			schema,
			codec,
			...deviceDescriptor
		} = descriptor;

		const createdResources: BufferResourceImpl<any>[] = [];
		try {
			const link = this.link({
				...(autoPack !== undefined ? { autoPack } : {}),
				...(schema !== undefined ? { schema } : {}),
			});
			const device = suppliedDevice ?? await this.requestDevice(
				adapterOptions,
				deviceDescriptor,
			);
			this.gpuDevice = device;
			device.addEventListener?.("uncapturederror", (event: any) => {
				console.error(
					"[Sandblaster] WebGPU validation error:",
					event.error?.message ?? event.error,
				);
			});

			const globalPlan = this.buildGlobalBufferPlan({
				...(autoPack !== undefined ? { autoPack } : {}),
				...(schema !== undefined ? { schema } : {}),
				...(codec !== undefined ? { codec } : {}),
			});
			const usageByResource = this.collectBufferUsages(link);
			for (const resource of this.resources) {
				createdResources.push(resource);
				this.materializeBuffer(
					device,
					resource,
					globalPlan,
					usageByResource.get(resource.id) ?? 0,
				);
			}

			for (const linked of link.programs) {
				if (linked.kind === "compute") {
					await this.compileComputeProgram(device, linked);
				} else {
					await this.compileRenderProgram(device, linked);
				}
			}

			this.currentState = "ready";
			return this;
		} catch (error) {
			for (const resource of createdResources) resource._destroy();
			for (const program of this.computePrograms) program._destroy();
			for (const program of this.renderPrograms) program._destroy();
			this.gpuDevice = undefined;
			this.currentState = "defining";
			throw error;
		}
	}

	computePass(
		callback: (pass: ComputePassRunner) => void,
		descriptor: GPUComputePassDescriptor = {},
	): void {
		this.assertReady("execute a compute pass");
		const device = this.device;
		const encoder = device.createCommandEncoder({
			label: descriptor.label ? `${descriptor.label}-encoder` : "sandblaster-compute",
		});
		const pass = encoder.beginComputePass(descriptor);
		const maxDimension = device.limits.maxComputeWorkgroupsPerDimension;

		const runner: ComputePassRunner = {
			run: (rawProgram, dispatch) => {
				const program = rawProgram as ComputeHandleImpl<any, any>;
				pass.setPipeline(program.pipeline);
				for (const [group, bindGroup] of program._getBindGroups()) {
					pass.setBindGroup(group, bindGroup);
				}
				this.dispatch(pass, program, dispatch, maxDimension);
			},
		};

		callback(runner);
		pass.end();
		device.queue.submit([encoder.finish()]);
	}

	/**
	 * Encode one command buffer. Render passes are exposed as encoder.render(),
	 * while untouched operations remain available through encoder.gpu.
	 */
	submit(
		callback: (encoder: SandblasterCommandEncoder) => void,
		descriptor: GPUCommandEncoderDescriptor = {},
	): void {
		this.assertReady("submit commands");
		const device = this.device;
		const gpu = device.createCommandEncoder(descriptor);
		const encoder: SandblasterCommandEncoder = {
			gpu,
			render: (passDescriptor, passCallback) => {
				const pass = gpu.beginRenderPass(passDescriptor);
				const runner: RenderPassRunner = {
					gpu: pass,
					setPipeline: (rawProgram: AnyRenderHandle) => {
						const program = rawProgram as RenderHandleImpl<any, any, any, any, any>;
						pass.setPipeline(program.pipeline);
						for (const [group, bindGroup] of program._getBindGroups()) {
							pass.setBindGroup(group, bindGroup);
						}
					},
					setVertexBuffer: (slot, buffer, offset, size) =>
						pass.setVertexBuffer(slot, buffer, offset, size),
					setIndexBuffer: (buffer, indexFormat, offset, size) =>
						pass.setIndexBuffer(buffer, indexFormat, offset, size),
					draw: (vertexCount, instanceCount, firstVertex, firstInstance) =>
						pass.draw(vertexCount, instanceCount, firstVertex, firstInstance),
					drawIndexed: (indexCount, instanceCount, firstIndex, baseVertex, firstInstance) =>
						pass.drawIndexed(indexCount, instanceCount, firstIndex, baseVertex, firstInstance),
					drawIndirect: (buffer, offset) => pass.drawIndirect(buffer, offset),
					drawIndexedIndirect: (buffer, offset) =>
						pass.drawIndexedIndirect(buffer, offset),
				};
				passCallback(runner);
				pass.end();
			},
		};
		callback(encoder);
		device.queue.submit([gpu.finish()]);
	}

	destroy(): void {
		if (this.currentState === "destroyed") return;
		for (const program of this.computePrograms) program._destroy();
		for (const program of this.renderPrograms) program._destroy();
		for (const resource of this.resources) resource._destroy();
		this.gpuDevice = undefined;
		this.emptyBindGroupLayout = undefined;
		this.currentState = "destroyed";
	}

	private dispatch(
		pass: GPUComputePassEncoder,
		program: ComputeHandleImpl<any, any>,
		dispatch: ComputeDispatch,
		maxDimension: number,
	): void {
		if ("items" in dispatch) {
			const [x, y, z] = program.manifest.workgroupSize;
			if (y !== 1 || z !== 1) {
				throw new Error(
					`items dispatch requires a one-dimensional workgroup, got [${x}, ${y}, ${z}].`,
				);
			}
			const groups = Math.ceil(dispatch.items / x);
			if (groups > maxDimension) {
				throw new Error(
					`Dispatch requires ${groups} workgroups, but the device limit is ${maxDimension}.`,
				);
			}
			pass.dispatchWorkgroups(groups);
			return;
		}
		if ("workgroups" in dispatch) {
			const [x, y = 1, z = 1] = dispatch.workgroups;
			if (x > maxDimension || y > maxDimension || z > maxDimension) {
				throw new Error(
					`Workgroup dimensions [${x}, ${y}, ${z}] exceed device limit ${maxDimension}.`,
				);
			}
			pass.dispatchWorkgroups(x, y, z);
			return;
		}
		pass.dispatchWorkgroupsIndirect(
			dispatch.indirectBuffer.gpu,
			dispatch.indirectOffset ?? 0,
		);
	}

	private collectBufferUsages(
		link: SandblasterLinkResult,
	): Map<number, GPUBufferUsageFlags> {
		const usages = new Map<number, GPUBufferUsageFlags>();
		for (const resource of this.resources) {
			let usage = resource.descriptor.usage ?? 0;
			usage |= GPU_BUFFER_USAGE.COPY_DST;
			if (resource.descriptor.readback) usage |= GPU_BUFFER_USAGE.COPY_SRC;
			usages.set(resource.id, usage);
		}
		for (const program of link.programs) {
			for (const binding of program.manifest.bindings) {
				const previous = usages.get(binding.resourceId) ?? 0;
				const required = binding.buffer.type === "uniform"
					? GPU_BUFFER_USAGE.UNIFORM
					: GPU_BUFFER_USAGE.STORAGE;
				usages.set(binding.resourceId, previous | required);
			}
		}
		return usages;
	}

	private buildGlobalBufferPlan(options: {
		autoPack?: boolean | undefined;
		schema?: PopSchemaSettingsPartial | undefined;
		codec?: "jit" | "interpreted" | undefined;
	}): GlobalBufferPlan | null {
		const roots = [...new Set(
			this.resources.map((resource) => resolveNamedType(resource.type, this.aliases)),
		)];
		if (roots.length === 0) return null;
		const module = (this.scope as any).export(...roots);
		const { plan } = new SchemaAnalyzer().analyze(module, {
			...this.options.schema,
			...options.schema,
			layout: "std430",
			mode: "binary",
			autoPack: options.autoPack ?? options.schema?.autoPack ?? this.options.schema?.autoPack ?? false,
		});
		const codecMode = options.codec ?? this.options.codec ?? "jit";
		return {
			plan,
			codecs: codecMode === "interpreted"
				? createInterpretedCodec(plan)
				: createRuntimeCodec(plan),
			byName: new Map(plan.types.map((type) => [type.name, type])),
		};
	}

	private materializeBuffer(
		device: GPUDevice,
		resource: BufferResourceImpl<any>,
		global: GlobalBufferPlan | null,
		usage: GPUBufferUsageFlags,
	): void {
		if (!global) throw new Error("Internal error: missing global buffer plan.");
		const typeName = resolveNamedType(resource.type, this.aliases);
		const typePlan = global.byName.get(typeName);
		if (!typePlan) throw new Error(`Missing TypePlan for '${typeName}'.`);
		const count = resource.descriptor.count ?? 1;
		if (!Number.isInteger(count) || count <= 0) {
			throw new Error(`Buffer count must be a positive integer, got ${count}.`);
		}
		const physicalStride = alignTo(
			Math.max(4, typePlan.paddedSize ?? typePlan.size ?? 4),
			4,
		);
		const requiredSize = physicalStride * count;
		const byteSize = Math.max(resource.descriptor.size ?? 0, requiredSize);
		if (byteSize < requiredSize) {
			throw new Error(
				`Buffer '${resource.descriptor.label ?? typeName}' requires at least ${requiredSize} bytes.`,
			);
		}
		if (usage === 0 && !resource.descriptor.buffer) {
			throw new Error(
				`Buffer '${resource.descriptor.label ?? typeName}' has no inferred or explicit GPU usage.`,
			);
		}

		const info: CompiledBufferInfo = {
			resourceId: resource.id,
			typeName,
			typePlan,
			count,
			physicalStride,
			byteSize,
			usage,
		};
		const codec = global.codecs.get(typeName);
		const existing = resource.descriptor.buffer;
		let buffer: GPUBuffer;
		if (existing) {
			if (existing.size < byteSize) {
				throw new Error(
					`External buffer '${resource.descriptor.label ?? typeName}' has ${existing.size} bytes; ${byteSize} are required.`,
				);
			}
			if ((existing.usage & usage) !== usage) {
				throw new Error(
					`External buffer '${resource.descriptor.label ?? typeName}' is missing required usage flags ${usage}.`,
				);
			}
			buffer = existing;
		} else {
			buffer = device.createBuffer({
				size: byteSize,
				usage,
				...(resource.descriptor.label !== undefined
					? { label: resource.descriptor.label }
					: {}),
				...(resource.descriptor.mappedAtCreation !== undefined
					? { mappedAtCreation: resource.descriptor.mappedAtCreation }
					: {}),
			});
		}

		resource._materialize(device, buffer, info, codec);
		const initial = resource.encodeInitialValue();
		if (initial) {
			if (!existing && resource.descriptor.mappedAtCreation) {
				new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(initial));
				buffer.unmap();
			} else {
				device.queue.writeBuffer(buffer, 0, initial);
			}
		} else if (!existing && resource.descriptor.mappedAtCreation) {
			buffer.unmap();
		}
	}

	private validateProgramGroups(device: GPUDevice, linked: LinkedProgram): void {
		if (linked.manifest.groups.some((group) => group >= device.limits.maxBindGroups)) {
			throw new Error(
				`Program '${linked.manifest.label}' uses a bind group outside maxBindGroups=${device.limits.maxBindGroups}.`,
			);
		}
		const counts = new Map<number, number>();
		for (const binding of linked.manifest.bindings) {
			counts.set(binding.group, (counts.get(binding.group) ?? 0) + 1);
		}
		for (const [group, count] of counts) {
			if (count > device.limits.maxBindingsPerBindGroup) {
				throw new Error(
					`Group ${group} has ${count} bindings, exceeding maxBindingsPerBindGroup=${device.limits.maxBindingsPerBindGroup}.`,
				);
			}
	}
	}

	private async createProgramBindings(
		device: GPUDevice,
		linked: LinkedProgram,
		entryPoints: readonly string[],
	): Promise<CompiledProgramBindings> {
		this.validateProgramGroups(device, linked);
		const bindingsByGroup = new Map<number, LinkedBindingManifest[]>();
		for (const binding of linked.manifest.bindings) {
			const group = bindingsByGroup.get(binding.group) ?? [];
			group.push(binding);
			bindingsByGroup.set(binding.group, group);
		}
		const maxGroup = Math.max(-1, ...bindingsByGroup.keys());
		const layouts: GPUBindGroupLayout[] = [];
		const bindGroups = new Map<number, GPUBindGroup>();
		for (let groupIndex = 0; groupIndex <= maxGroup; groupIndex++) {
			const groupBindings = bindingsByGroup.get(groupIndex);
			if (!groupBindings) {
				layouts.push(this.getEmptyBindGroupLayout(device));
				continue;
			}
			const layout = device.createBindGroupLayout({
				label: `${linked.manifest.label}-group-${groupIndex}`,
				entries: groupBindings.map((binding) => ({
					binding: binding.binding,
					visibility: binding.visibility,
					buffer: binding.buffer,
				})),
			});
			layouts.push(layout);
			const entries: GPUBindGroupEntry[] = groupBindings.map((binding) => {
				const resource = this.resources.find(
					(candidate) => candidate.id === binding.resourceId,
				);
				if (!resource) throw new Error(`Missing resource ${binding.resourceId}.`);
				return {
					binding: binding.binding,
					resource: {
						buffer: resource.gpu,
						...(binding.resourceBinding ?? {}),
					},
				};
			});
			bindGroups.set(groupIndex, device.createBindGroup({
				label: `${linked.manifest.label}-group-${groupIndex}`,
				layout,
				entries,
			}));
		}

		const pipelineLayout = device.createPipelineLayout({
			label: `${linked.manifest.label}-layout`,
			bindGroupLayouts: layouts,
		});
		const module = device.createShaderModule({
			label: linked.manifest.label,
			code: linked.source,
			compilationHints: entryPoints.map((entryPoint) => ({
				entryPoint,
				layout: pipelineLayout,
			})),
		});
		const compilationInfo = await module.getCompilationInfo();
		const errors = compilationInfo.messages.filter((message) => message.type === "error");
		if (errors.length > 0) {
			const details = errors.map((error) =>
				`[${error.lineNum}:${error.linePos}] ${error.message}`,
			).join("\n");
			throw new Error(
				`WGSL compilation failed for '${linked.manifest.label}':\n${details}\n\n${linked.source}`,
			);
		}
		return { pipelineLayout, bindGroups, module };
	}

	private async compileComputeProgram(
		device: GPUDevice,
		linked: Extract<LinkedProgram, { kind: "compute" }>,
	): Promise<void> {
		const handle = linked.handle as ComputeHandleImpl<any, any>;
		const [wgX, wgY, wgZ] = linked.manifest.workgroupSize;
		if (wgX > device.limits.maxComputeWorkgroupSizeX
			|| wgY > device.limits.maxComputeWorkgroupSizeY
			|| wgZ > device.limits.maxComputeWorkgroupSizeZ
			|| wgX * wgY * wgZ > device.limits.maxComputeInvocationsPerWorkgroup) {
			throw new Error(
				`Workgroup size [${wgX}, ${wgY}, ${wgZ}] exceeds device limits.`,
			);
		}
		const compiled = await this.createProgramBindings(
			device,
			linked,
			[linked.manifest.entryPoint],
		);
		const pipeline = await device.createComputePipelineAsync({
			layout: compiled.pipelineLayout,
			...(handle.descriptor.label !== undefined
				? { label: handle.descriptor.label }
				: {}),
			compute: {
				module: compiled.module,
				entryPoint: linked.manifest.entryPoint,
				...(handle.descriptor.compute.constants !== undefined
					? { constants: handle.descriptor.compute.constants }
					: {}),
			},
		});
		handle._compile(pipeline, compiled.bindGroups);
	}

	private async compileRenderProgram(
		device: GPUDevice,
		linked: Extract<LinkedProgram, { kind: "render" }>,
	): Promise<void> {
		const handle = linked.handle as RenderHandleImpl<any, any, any, any, any>;
		const entryPoints = [
			linked.manifest.vertex.entryPoint,
			...(linked.manifest.fragment ? [linked.manifest.fragment.entryPoint] : []),
		];
		const compiled = await this.createProgramBindings(device, linked, entryPoints);
		const descriptor = handle.descriptor;
		const pipeline = await device.createRenderPipelineAsync({
			layout: compiled.pipelineLayout,
			...(descriptor.label !== undefined ? { label: descriptor.label } : {}),
			vertex: {
				module: compiled.module,
				entryPoint: linked.manifest.vertex.entryPoint,
				...(descriptor.vertex.constants !== undefined
					? { constants: descriptor.vertex.constants }
					: {}),
				...(descriptor.vertex.buffers !== undefined
					? { buffers: descriptor.vertex.buffers }
					: {}),
			},
			...(descriptor.fragment && linked.manifest.fragment
				? {
					fragment: {
						module: compiled.module,
						entryPoint: linked.manifest.fragment.entryPoint,
						targets: descriptor.fragment.targets,
						...(descriptor.fragment.constants !== undefined
							? { constants: descriptor.fragment.constants }
							: {}),
					},
				} : {}),
			...(descriptor.primitive !== undefined ? { primitive: descriptor.primitive } : {}),
			...(descriptor.depthStencil !== undefined
				? { depthStencil: descriptor.depthStencil }
				: {}),
			...(descriptor.multisample !== undefined
				? { multisample: descriptor.multisample }
				: {}),
		});
		handle._compile(pipeline, compiled.bindGroups);
	}

	private getEmptyBindGroupLayout(device: GPUDevice): GPUBindGroupLayout {
		if (!this.emptyBindGroupLayout) {
			this.emptyBindGroupLayout = device.createBindGroupLayout({
				label: "sandblaster-empty-group",
				entries: [],
			});
		}
		return this.emptyBindGroupLayout;
	}

	private async requestDevice(
		adapterOptions: GPURequestAdapterOptions | undefined,
		descriptor: GPUDeviceDescriptor,
	): Promise<GPUDevice> {
		const gpu = (globalThis.navigator as Navigator | undefined)?.gpu;
		if (!gpu) {
			throw new Error(
				"WebGPU is unavailable. Pass an existing GPUDevice to engine.compile({ device }).",
			);
		}
		const adapter = await gpu.requestAdapter(adapterOptions);
		if (!adapter) throw new Error("Failed to acquire a GPUAdapter.");
		return adapter.requestDevice(descriptor);
	}

	private assertDefining(action: string): void {
		if (this.currentState !== "defining") {
			throw new Error(
				`Cannot ${action} while Sandblaster state is '${this.currentState}'.`,
			);
		}
	}

	private assertReady(action: string): void {
		if (this.currentState !== "ready") {
			throw new Error(
				`Cannot ${action} while Sandblaster state is '${this.currentState}'. Call compile() first.`,
			);
		}
	}
}
