export interface FakeDeviceLog {
	buffers: GPUBufferDescriptor[];
	bindGroupLayouts: GPUBindGroupLayoutDescriptor[];
	pipelineLayouts: GPUPipelineLayoutDescriptor[];
	bindGroups: GPUBindGroupDescriptor[];
	shaders: GPUShaderModuleDescriptor[];
	pipelines: GPUComputePipelineDescriptor[];
	dispatches: number[][];
	submits: number;
}

export function createFakeDevice(): { device: GPUDevice; log: FakeDeviceLog } {
	const log: FakeDeviceLog = {
		buffers: [],
		bindGroupLayouts: [],
		pipelineLayouts: [],
		bindGroups: [],
		shaders: [],
		pipelines: [],
		dispatches: [],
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
				getCompilationInfo: async () => ({ messages: [] }),
			} as unknown as GPUShaderModule;
		},
		async createComputePipelineAsync(descriptor: GPUComputePipelineDescriptor) {
			log.pipelines.push(descriptor);
			return { label: descriptor.label ?? "" } as GPUComputePipeline;
		},
		createCommandEncoder() {
			return {
				beginComputePass() {
					return {
						setPipeline() {},
						setBindGroup() {},
						dispatchWorkgroups(x: number, y = 1, z = 1) {
							log.dispatches.push([x, y, z]);
						},
						dispatchWorkgroupsIndirect() {},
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
