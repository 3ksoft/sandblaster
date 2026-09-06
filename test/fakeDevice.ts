export interface FakeDeviceLog {
	buffers: GPUBufferDescriptor[];
	textures: GPUTextureDescriptor[];
	samplers: GPUSamplerDescriptor[];
	bindGroupLayouts: GPUBindGroupLayoutDescriptor[];
	pipelineLayouts: GPUPipelineLayoutDescriptor[];
	bindGroups: GPUBindGroupDescriptor[];
	shaders: GPUShaderModuleDescriptor[];
	pipelines: GPUComputePipelineDescriptor[];
	renderPipelines: GPURenderPipelineDescriptor[];
	renderPasses: GPURenderPassDescriptor[];
	dispatches: number[][];
	bindGroupSets: Array<{ group: number; bindGroup: GPUBindGroup; dynamicOffsets: number[] }>;
	draws: number[][];
	submits: number;
	/** Descriptors as they reached beginComputePass, for instrumentation tests. */
	computePasses: GPUComputePassDescriptor[];
	/** Command encoders the engine created itself. */
	commandEncoders: number;
	/**
	 * queue.writeBuffer() uploads. The fake device has no memory behind its
	 * buffers, so this is where encoded bytes can be observed.
	 */
	writes: Array<{ buffer: GPUBuffer; offset: number; bytes: Uint8Array }>;
	/** end() calls, to prove every pass was closed exactly once. */
	computePassEnds: number;
	querySets: GPUQuerySetDescriptor[];
	querySetResolves: Array<{ first: number; count: number }>;
}

/** Structural stand-in for GPUCompilationMessage (no __brand required). */
export interface FakeCompilationMessage {
	message: string;
	type: "error" | "warning" | "info";
	lineNum?: number;
	linePos?: number;
	offset?: number;
	length?: number;
}

export interface FakeDeviceOptions {
	/**
	 * Compilation messages returned by getCompilationInfo(), keyed by shader
	 * module label (the program's manifest label). Read lazily at compile time,
	 * so tests can mutate the map between compiles.
	 */
	shaderDiagnostics?: Record<string, FakeCompilationMessage[]>;
	/**
	 * Program labels whose async pipeline creation should reject, simulating
	 * GPU pipeline validation errors.
	 */
	pipelineFailures?: readonly string[];
	/** Advertise optional device features, e.g. ["timestamp-query"]. */
	features?: readonly string[];
	/**
	 * Raw timestamp values the readback buffer should contain, as
	 * [begin, end] pairs in nanoseconds.
	 */
	timestamps?: readonly bigint[];
}

export function createFakeDevice(
	options: FakeDeviceOptions = {},
): { device: GPUDevice; log: FakeDeviceLog } {
	const log: FakeDeviceLog = {
		buffers: [],
		textures: [],
		samplers: [],
		bindGroupLayouts: [],
		pipelineLayouts: [],
		bindGroups: [],
		shaders: [],
		pipelines: [],
		renderPipelines: [],
		renderPasses: [],
		dispatches: [],
		bindGroupSets: [],
		draws: [],
		submits: 0,
		computePasses: [],
		commandEncoders: 0,
		writes: [],
		computePassEnds: 0,
		querySets: [],
		querySetResolves: [],
	};
	const queue = {
		writeBuffer(buffer: GPUBuffer, offset: number, data: ArrayBufferView | ArrayBuffer) {
			const view = ArrayBuffer.isView(data)
				? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
				: new Uint8Array(data);
			log.writes.push({ buffer, offset, bytes: new Uint8Array(view) });
		},
		submit(commandBuffers: Iterable<GPUCommandBuffer>) {
			log.submits += [...commandBuffers].length;
		},
		onSubmittedWorkDone: () => Promise.resolve(),
	} as unknown as GPUQueue;
	const features = new Set(options.features ?? []);
	const device = {
		queue,
		features,
		createQuerySet(descriptor: GPUQuerySetDescriptor) {
			log.querySets.push(descriptor);
			return { count: descriptor.count, type: descriptor.type, destroy() {} } as unknown as GPUQuerySet;
		},
		limits: {
			maxComputeWorkgroupsPerDimension: 65535,
			maxComputeWorkgroupSizeX: 256,
			maxComputeWorkgroupSizeY: 256,
			maxComputeWorkgroupSizeZ: 64,
			maxComputeInvocationsPerWorkgroup: 256,
			maxBindGroups: 4,
			maxBindingsPerBindGroup: 1000,
		},
		addEventListener() {},
		createBuffer(descriptor: GPUBufferDescriptor) {
			log.buffers.push(descriptor);
			const bytes = new ArrayBuffer(Number(descriptor.size));
			// Seed a readback buffer with the caller's fake timestamps so the
			// probe can be exercised without a real GPU.
			if (options.timestamps && (Number(descriptor.usage) & 0x0001) !== 0) {
				const view = new BigUint64Array(bytes);
				for (let i = 0; i < options.timestamps.length && i < view.length; i++) {
					view[i] = options.timestamps[i]!;
				}
			}
			return {
				size: descriptor.size,
				usage: descriptor.usage,
				mapAsync: () => Promise.resolve(),
				getMappedRange: () => bytes,
				unmap() {},
				destroy() {},
			} as unknown as GPUBuffer;
		},
		createTexture(descriptor: GPUTextureDescriptor) {
			log.textures.push(descriptor);
			const size = Array.isArray(descriptor.size)
				? descriptor.size
				: descriptor.size as GPUExtent3DDict;
			const width = Array.isArray(size) ? Number(size[0]) : Number(size.width);
			const height = Array.isArray(size) ? Number(size[1] ?? 1) : Number(size.height ?? 1);
			const depthOrArrayLayers = Array.isArray(size) ? Number(size[2] ?? 1) : Number(size.depthOrArrayLayers ?? 1);
			return {
				width,
				height,
				depthOrArrayLayers,
				mipLevelCount: descriptor.mipLevelCount ?? 1,
				sampleCount: descriptor.sampleCount ?? 1,
				dimension: descriptor.dimension ?? "2d",
				format: descriptor.format,
				usage: descriptor.usage,
				createView(viewDescriptor?: GPUTextureViewDescriptor) {
					return { texture: this, descriptor: viewDescriptor } as unknown as GPUTextureView;
				},
				destroy() {},
			} as unknown as GPUTexture;
		},
		createSampler(descriptor: GPUSamplerDescriptor = {}) {
			log.samplers.push(descriptor);
			return { descriptor } as unknown as GPUSampler;
		},
		createBindGroupLayout(descriptor: GPUBindGroupLayoutDescriptor) {
			log.bindGroupLayouts.push(descriptor);
			return { label: descriptor.label ?? "" } as GPUBindGroupLayout;
		},
		createPipelineLayout(descriptor: GPUPipelineLayoutDescriptor) {
			log.pipelineLayouts.push(descriptor);
			return { label: descriptor.label ?? "" } as GPUPipelineLayout;
		},
		createBindGroup(descriptor: GPUBindGroupDescriptor) {
			log.bindGroups.push(descriptor);
			return { label: descriptor.label ?? "" } as GPUBindGroup;
		},
		createShaderModule(descriptor: GPUShaderModuleDescriptor) {
			log.shaders.push(descriptor);
			return {
				label: descriptor.label ?? "",
				getCompilationInfo: async () => ({
					messages: options.shaderDiagnostics?.[descriptor.label ?? ""] ?? [],
				}),
			} as unknown as GPUShaderModule;
		},
		async createComputePipelineAsync(descriptor: GPUComputePipelineDescriptor) {
			if (options.pipelineFailures?.includes(descriptor.label ?? "")) {
				throw new Error(`pipeline rejected for '${descriptor.label}'`);
			}
			log.pipelines.push(descriptor);
			return { label: descriptor.label ?? "" } as GPUComputePipeline;
		},
		async createRenderPipelineAsync(descriptor: GPURenderPipelineDescriptor) {
			if (options.pipelineFailures?.includes(descriptor.label ?? "")) {
				throw new Error(`pipeline rejected for '${descriptor.label}'`);
			}
			log.renderPipelines.push(descriptor);
			return { label: descriptor.label ?? "" } as GPURenderPipeline;
		},
		createCommandEncoder() {
			log.commandEncoders++;
			return {
				beginComputePass(descriptor: GPUComputePassDescriptor = {}) {
					log.computePasses.push(descriptor);
					return {
						setPipeline() {},
						setBindGroup(group: number, bindGroup: GPUBindGroup, dynamicOffsets?: Iterable<number>) {
							log.bindGroupSets.push({
								group,
								bindGroup,
								dynamicOffsets: dynamicOffsets ? [...dynamicOffsets] : [],
							});
						},
						dispatchWorkgroups(x: number, y = 1, z = 1) {
							log.dispatches.push([x, y, z]);
						},
						dispatchWorkgroupsIndirect() {},
						end() { log.computePassEnds++; },
					};
				},
				beginRenderPass(descriptor: GPURenderPassDescriptor) {
					log.renderPasses.push(descriptor);
					return {
						setPipeline() {},
						setBindGroup() {},
						setVertexBuffer() {},
						setIndexBuffer() {},
						draw(vertexCount: number, instanceCount = 1, firstVertex = 0, firstInstance = 0) {
							log.draws.push([vertexCount, instanceCount, firstVertex, firstInstance]);
						},
						drawIndexed(indexCount: number, instanceCount = 1, firstIndex = 0, baseVertex = 0, firstInstance = 0) {
							log.draws.push([indexCount, instanceCount, firstIndex, baseVertex, firstInstance]);
						},
						drawIndirect() {},
						drawIndexedIndirect() {},
						end() {},
					};
				},
				copyBufferToBuffer() {},
				resolveQuerySet(
					_set: GPUQuerySet,
					first: number,
					count: number,
				) {
					log.querySetResolves.push({ first, count });
				},
				finish() { return {} as GPUCommandBuffer; },
			};
		},
	} as unknown as GPUDevice;
	return { device, log };
}
