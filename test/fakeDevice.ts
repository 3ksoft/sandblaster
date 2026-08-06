export interface FakeDeviceLog {
	buffers: GPUBufferDescriptor[];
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
}

export function createFakeDevice(
	options: FakeDeviceOptions = {},
): { device: GPUDevice; log: FakeDeviceLog } {
	const log: FakeDeviceLog = {
		buffers: [],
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
	};
	const queue = {
		writeBuffer() {},
		submit(commandBuffers: Iterable<GPUCommandBuffer>) {
			log.submits += [...commandBuffers].length;
		},
	} as unknown as GPUQueue;
	const device = {
		queue,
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
			return {
				size: descriptor.size,
				usage: descriptor.usage,
				getMappedRange: () => bytes,
				unmap() {},
				destroy() {},
			} as unknown as GPUBuffer;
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
			return {
				beginComputePass() {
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
						end() {},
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
				finish() { return {} as GPUCommandBuffer; },
			};
		},
	} as unknown as GPUDevice;
	return { device, log };
}
