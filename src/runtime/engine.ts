/**
 * SandblasterRuntime — executes the compute programs of a runtime artifact.
 *
 * The artifact-backed half of Sandblaster, rewritten so it depends only on the
 * WebGPU API and on plain data: no ArkType, no @schema-pop, no JSON parsing
 * and no plan-derived codecs. Buffers are exposed as bytes; callers encode
 * records with generated codecs. It is written against the global WebGPU
 * type names and the subset of the API every host shares — browsers, Dawn
 * under bun/node and scriptc executables (@sandblaster/native) — which also
 * rules out `any`, key iteration over records and unions of typed arrays.
 *
 * Differences from `Sandblaster.fromArtifact()`:
 *  - compute programs and buffers only (no render, textures, samplers);
 *  - per-run resource overrides and dynamic offsets are lists, not records;
 *  - pipeline-overridable constants are rejected (hosts disagree on their shape);
 *  - no Sandometer: pass timestampWrites through the pass descriptor instead.
 */
import type { RuntimeArtifact, RuntimeBinding, RuntimeBufferArtifact, RuntimeProgram } from "./types";

// WebGPU flag values (identical in the JS API and webgpu.h). Globals such as
// GPUBufferUsage do not exist in every host.
const USAGE_MAP_READ = 0x0001;
const USAGE_COPY_SRC = 0x0004;
const USAGE_COPY_DST = 0x0008;
const USAGE_UNIFORM = 0x0040;
const USAGE_STORAGE = 0x0080;
const MAP_READ = 0x0001;

export type RuntimeState = "defining" | "compiling" | "ready" | "destroyed";

/** Runtime-only buffer fields the artifact does not carry, keyed by label. */
export interface RuntimeBufferOption {
	readonly label: string;
	/** Minimum byte size; the artifact's layout size is used when larger. */
	readonly size?: number;
	/** Adds COPY_SRC so readBytes() works. */
	readonly readback?: boolean;
	/** Extra usage flags. */
	readonly usage?: number;
}

export interface RuntimeOptions {
	readonly buffers?: readonly RuntimeBufferOption[];
}

export interface RuntimeDiagnostic {
	readonly type: string;
	readonly message: string;
	readonly lineNum: number;
	readonly linePos: number;
}

export interface RuntimeProgramResult {
	readonly label: string;
	readonly status: "compiled" | "failed";
	/** Failure reason, "" when compiled. */
	readonly message: string;
	readonly diagnostics: readonly RuntimeDiagnostic[];
}

export interface RuntimeCompileResult {
	readonly status: "ok" | "partial" | "failed";
	readonly total: number;
	readonly ok: number;
	readonly failed: number;
	readonly programs: readonly RuntimeProgramResult[];
	readonly elapsedMs: number;
}

export interface RuntimeCompileDescriptor {
	readonly device: GPUDevice;
}

export interface RuntimeDispatch {
	readonly workgroups?: readonly [number, number, number];
	readonly indirectBuffer?: GPUBuffer;
	readonly indirectOffset?: number;
}

export interface RuntimeDynamicOffset {
	readonly name: string;
	readonly offset: number;
}

export interface RuntimeResourceOverride {
	readonly name: string;
	readonly buffer: GPUBuffer;
	/** Defaults to the binding's artifact window. */
	readonly offset?: number;
	readonly size?: number;
}

export interface RuntimeRunOptions {
	readonly dynamicOffsets?: readonly RuntimeDynamicOffset[];
	readonly resources?: readonly RuntimeResourceOverride[];
}

export interface RuntimeBufferInfo {
	readonly resourceId: number;
	readonly typeName: string;
	readonly count: number;
	readonly physicalStride: number;
	readonly byteSize: number;
	readonly usage: number;
}

function bufferEntry(binding: number, buffer: GPUBuffer, offset: number, size: number): GPUBindGroupEntry {
	return size < 0
		? { binding, resource: { buffer, offset } }
		: { binding, resource: { buffer, offset, size } };
}

// ---------------------------------------------------------------------------

export class RuntimeBuffer {
	readonly resourceId: number;
	readonly label: string;
	readonly typeName: string;
	private gpuBuffer: GPUBuffer | undefined;
	private info: RuntimeBufferInfo | undefined;
	private device: GPUDevice | undefined;
	private staging: GPUBuffer | undefined;
	private reading = false;

	constructor(
		readonly artifact: RuntimeBufferArtifact,
		readonly option: RuntimeBufferOption | undefined,
	) {
		this.resourceId = artifact.resourceId;
		this.label = artifact.label;
		this.typeName = artifact.typeName;
	}

	get gpu(): GPUBuffer {
		const buffer = this.gpuBuffer;
		if (buffer === undefined) throw new Error(`Buffer '${this.label}' is not available before compile().`);
		return buffer;
	}

	get compiledInfo(): RuntimeBufferInfo {
		const info = this.info;
		if (info === undefined) throw new Error(`Buffer '${this.label}' layout is not available before compile().`);
		return info;
	}

	_materialize(device: GPUDevice, usage: number): void {
		const layoutSize = this.artifact.physicalStride * this.artifact.count;
		const byteSize = Math.max(this.option?.size ?? 0, layoutSize);
		this.gpuBuffer = device.createBuffer({
			label: this.label.length > 0 ? this.label : `sandblaster.buffer.${this.resourceId}`,
			size: byteSize,
			usage,
		});
		this.info = {
			resourceId: this.resourceId,
			typeName: this.typeName,
			count: this.artifact.count,
			physicalStride: this.artifact.physicalStride,
			byteSize,
			usage,
		};
		this.device = device;
	}

	/** Queue a write of raw bytes (encode records with a generated codec). */
	writeBytes(bytes: Uint8Array, offset = 0): void {
		const device = this.device;
		if (device === undefined) throw new Error(`Cannot write buffer '${this.label}' before compile().`);
		device.queue.writeBuffer(this.gpu, offset, bytes);
	}

	/** Copy [offset, offset + size) out through a reused staging buffer. */
	async readBytes(offset = 0, size?: number): Promise<Uint8Array> {
		const device = this.device;
		if (device === undefined) throw new Error(`Cannot read buffer '${this.label}' before compile().`);
		if ((this.compiledInfo.usage & USAGE_COPY_SRC) === 0) {
			throw new Error(`Buffer '${this.label}' was not created with readback: true.`);
		}
		if (this.reading) throw new Error(`Buffer '${this.label}' already has a readback in flight.`);
		const length = size ?? this.compiledInfo.byteSize - offset;
		const stagingSize = Math.ceil(length / 4) * 4;
		let staging = this.staging;
		if (staging === undefined || staging.size < stagingSize) {
			if (staging !== undefined) staging.destroy();
			staging = device.createBuffer({
				label: `${this.label}-readback`,
				size: stagingSize,
				usage: USAGE_MAP_READ | USAGE_COPY_DST,
			});
			this.staging = staging;
		}
		this.reading = true;
		try {
			const encoder = device.createCommandEncoder({ label: `${this.label}-readback` });
			encoder.copyBufferToBuffer(this.gpu, offset, staging, 0, stagingSize);
			device.queue.submit([encoder.finish()]);
			await staging.mapAsync(MAP_READ, 0, stagingSize);
			const bytes = new Uint8Array(staging.getMappedRange(0, stagingSize)).slice(0, length);
			staging.unmap();
			return bytes;
		} finally {
			this.reading = false;
		}
	}

	_destroy(): void {
		if (this.gpuBuffer !== undefined) this.gpuBuffer.destroy();
		if (this.staging !== undefined) this.staging.destroy();
		this.gpuBuffer = undefined;
		this.staging = undefined;
		this.info = undefined;
		this.device = undefined;
	}
}

// ---------------------------------------------------------------------------

/** One bind group of a compiled program, with its bindings in binding order. */
export class RuntimeGroupPlan {
	readonly dynamicNames: string[] = [];
	readonly overrides = new Map<string, GPUBindGroup>();

	constructor(
		readonly index: number,
		readonly bindings: RuntimeBinding[],
		readonly layout: GPUBindGroupLayout,
		readonly defaultGroup: GPUBindGroup,
	) {
		for (const binding of bindings) {
			if (binding.buffer.hasDynamicOffset) this.dynamicNames.push(binding.name);
		}
	}
}

export class RuntimeComputeProgram {
	readonly id: number;
	readonly label: string;
	private compiledPipeline: GPUComputePipeline | undefined;
	private plans: RuntimeGroupPlan[] = [];

	constructor(readonly manifest: RuntimeProgram) {
		this.id = manifest.id;
		this.label = manifest.label;
	}

	get pipeline(): GPUComputePipeline {
		const pipeline = this.compiledPipeline;
		if (pipeline === undefined) throw new Error(`Compute program '${this.label}' is not compiled.`);
		return pipeline;
	}

	get groups(): readonly RuntimeGroupPlan[] {
		return this.plans;
	}

	_compile(pipeline: GPUComputePipeline, plans: RuntimeGroupPlan[]): void {
		this.compiledPipeline = pipeline;
		this.plans = plans;
	}

	_reset(): void {
		this.compiledPipeline = undefined;
		this.plans = [];
	}

	hasBinding(name: string): boolean {
		for (const binding of this.manifest.bindings) if (binding.name === name) return true;
		return false;
	}

	isDynamic(name: string): boolean {
		for (const binding of this.manifest.bindings) {
			if (binding.name === name) return binding.buffer.hasDynamicOffset;
		}
		return false;
	}
}

// ---------------------------------------------------------------------------

export class RuntimeComputePass {
	constructor(
		readonly gpu: GPUComputePassEncoder,
		private readonly engine: SandblasterRuntime,
	) {}

	run(program: RuntimeComputeProgram, dispatch: RuntimeDispatch, options?: RuntimeRunOptions): void {
		this.gpu.setPipeline(program.pipeline);
		this.engine._bindGroups(this.gpu, program, options);
		const workgroups = dispatch.workgroups;
		if (workgroups !== undefined) {
			const limit = this.engine.device.limits.maxComputeWorkgroupsPerDimension;
			const x = workgroups[0];
			const y = workgroups[1];
			const z = workgroups[2];
			if (x > limit || y > limit || z > limit) {
				throw new Error(`Workgroup dimensions [${x}, ${y}, ${z}] exceed device limit ${limit}.`);
			}
			this.gpu.dispatchWorkgroups(x, y, z);
			return;
		}
		const indirect = dispatch.indirectBuffer;
		if (indirect === undefined) throw new Error(`Dispatch of '${program.label}' names neither workgroups nor an indirect buffer.`);
		this.gpu.dispatchWorkgroupsIndirect(indirect, dispatch.indirectOffset ?? 0);
	}
}

export class RuntimeCommandEncoder {
	constructor(
		readonly gpu: GPUCommandEncoder,
		private readonly engine: SandblasterRuntime,
	) {}

	/** Record one compute pass; argument order matches Sandblaster's encoder. */
	compute(descriptor: GPUComputePassDescriptor, callback: (pass: RuntimeComputePass) => void): void {
		const pass = this.gpu.beginComputePass(descriptor);
		callback(new RuntimeComputePass(pass, this.engine));
		pass.end();
	}
}

// ---------------------------------------------------------------------------

export class SandblasterRuntime {
	private currentState: RuntimeState = "defining";
	private gpuDevice: GPUDevice | undefined;
	private readonly buffers: RuntimeBuffer[] = [];
	private readonly buffersById = new Map<number, RuntimeBuffer>();
	private readonly programs: RuntimeComputeProgram[] = [];
	/**
	 * Buffers seen as resource overrides; the index is their identity in bind
	 * group cache keys. A list rather than a Map because AOT targets only key
	 * maps by numbers and strings. It pins those buffers, which are long-lived
	 * weight pages in practice.
	 */
	private readonly overrideBuffers: GPUBuffer[] = [];
	private emptyLayout: GPUBindGroupLayout | undefined;

	private constructor(readonly artifact: RuntimeArtifact) {}

	static fromArtifact(artifact: RuntimeArtifact, options: RuntimeOptions = {}): SandblasterRuntime {
		if (artifact.format !== "sandblaster-runtime" || artifact.version !== 1) {
			throw new Error("SandblasterRuntime.fromArtifact: expected a version 1 runtime artifact.");
		}
		const engine = new SandblasterRuntime(artifact);
		const bufferOptions = options.buffers ?? [];
		for (const option of bufferOptions) {
			let matches = 0;
			for (const buffer of artifact.buffers) if (buffer.label === option.label) matches++;
			// A key that matches nothing is a typo; silently dropping a readback
			// flag would only surface as a failing readBytes() much later.
			if (matches !== 1) {
				throw new Error(`Buffer option '${option.label}' matches ${matches} artifact buffers; expected exactly one.`);
			}
		}
		for (const linked of artifact.buffers) {
			let option: RuntimeBufferOption | undefined;
			for (const candidate of bufferOptions) if (candidate.label === linked.label) option = candidate;
			const buffer = new RuntimeBuffer(linked, option);
			engine.buffers.push(buffer);
			engine.buffersById.set(linked.resourceId, buffer);
		}
		for (const program of artifact.programs) {
			if (program.constants.length > 0) {
				throw new Error(`Program '${program.label}' uses pipeline constants, which SandblasterRuntime does not support.`);
			}
			engine.programs.push(new RuntimeComputeProgram(program));
		}
		return engine;
	}

	get state(): RuntimeState {
		return this.currentState;
	}

	get device(): GPUDevice {
		const device = this.gpuDevice;
		if (device === undefined) throw new Error("GPUDevice is not available before compile().");
		return device;
	}

	/** Look up a buffer by its artifact label. */
	resource(label: string): RuntimeBuffer {
		let found: RuntimeBuffer | undefined;
		let matches = 0;
		for (const buffer of this.buffers) {
			if (buffer.label === label) {
				found = buffer;
				matches++;
			}
		}
		if (found === undefined) throw new Error(`No buffer resource labelled '${label}'.`);
		if (matches > 1) throw new Error(`${matches} buffer resources are labelled '${label}'.`);
		return found;
	}

	resourceById(id: number): RuntimeBuffer {
		const buffer = this.buffersById.get(id);
		if (buffer === undefined) throw new Error(`No buffer resource with id ${id}.`);
		return buffer;
	}

	/** Look up a compute program by its linked label. */
	computeProgram(label: string): RuntimeComputeProgram {
		for (const program of this.programs) if (program.label === label) return program;
		throw new Error(`No compute program labelled '${label}'.`);
	}

	/**
	 * Create every buffer and pipeline on `device`. Per-program failures are
	 * collected rather than thrown; any failure rolls the engine back to
	 * 'defining' and destroys what was created, like Sandblaster.compile().
	 */
	async compile(descriptor: RuntimeCompileDescriptor): Promise<RuntimeCompileResult> {
		if (this.currentState !== "defining") {
			throw new Error(`Cannot compile while SandblasterRuntime state is '${this.currentState}'.`);
		}
		this.currentState = "compiling";
		const startedAt = Date.now();
		const device = descriptor.device;
		this.gpuDevice = device;
		try {
			for (const buffer of this.buffers) buffer._materialize(device, this.bufferUsage(buffer));
			const programs: RuntimeProgramResult[] = [];
			let failed = 0;
			for (const program of this.programs) {
				const result = await this.compileProgram(device, program);
				if (result.status === "failed") failed++;
				programs.push(result);
			}
			const total = programs.length;
			if (failed > 0) {
				this.rollback();
			} else {
				this.currentState = "ready";
			}
			return {
				status: failed === 0 ? "ok" : failed === total ? "failed" : "partial",
				total,
				ok: total - failed,
				failed,
				programs,
				elapsedMs: Date.now() - startedAt,
			};
		} catch (error) {
			this.rollback();
			throw error;
		}
	}

	/** Encode one command buffer and submit it. */
	submit(callback: (encoder: RuntimeCommandEncoder) => void, descriptor: GPUCommandEncoderDescriptor = {}): void {
		this.assertReady("submit commands");
		const device = this.device;
		const gpu = device.createCommandEncoder(descriptor);
		callback(new RuntimeCommandEncoder(gpu, this));
		device.queue.submit([gpu.finish()]);
	}

	/** Encode and submit a single compute pass. */
	computePass(callback: (pass: RuntimeComputePass) => void, descriptor: GPUComputePassDescriptor = {}): void {
		this.submit((encoder) => encoder.compute(descriptor, callback), { label: "sandblaster-compute" });
	}

	destroy(): void {
		if (this.currentState === "destroyed") return;
		for (const buffer of this.buffers) buffer._destroy();
		for (const program of this.programs) program._reset();
		this.gpuDevice = undefined;
		this.emptyLayout = undefined;
		this.currentState = "destroyed";
	}

	/** Bind every group of `program` on `pass`, applying per-run overrides. */
	_bindGroups(pass: GPUComputePassEncoder, program: RuntimeComputeProgram, options: RuntimeRunOptions | undefined): void {
		const overrides = options?.resources ?? [];
		const offsets = options?.dynamicOffsets ?? [];
		for (const override of overrides) {
			if (!program.hasBinding(override.name)) {
				throw new Error(`Program '${program.label}' has no buffer resource named '${override.name}'.`);
			}
		}
		for (const offset of offsets) {
			if (!program.isDynamic(offset.name)) {
				throw new Error(`Resource '${offset.name}' on '${program.label}' does not declare hasDynamicOffset.`);
			}
		}

		for (const group of program.groups) {
			let bindGroup = group.defaultGroup;
			if (overrides.length > 0) {
				let key = "";
				for (const binding of group.bindings) {
					for (const override of overrides) {
						if (override.name !== binding.name) continue;
						key += `${binding.binding}:${this.bufferIdentity(override.buffer)}:${override.offset ?? binding.offset}:${override.size ?? binding.size}|`;
					}
				}
				if (key.length > 0) {
					const cached = group.overrides.get(key);
					if (cached !== undefined) {
						bindGroup = cached;
					} else {
						bindGroup = this.createGroup(program, group, overrides);
						group.overrides.set(key, bindGroup);
					}
				}
			}

			if (group.dynamicNames.length === 0) {
				pass.setBindGroup(group.index, bindGroup);
			} else {
				const values: number[] = [];
				for (const name of group.dynamicNames) {
					let value = 0;
					for (const offset of offsets) if (offset.name === name) value = offset.offset;
					values.push(value);
				}
				pass.setBindGroup(group.index, bindGroup, values);
			}
		}
	}

	// -------------------------------------------------------------------------

	private assertReady(action: string): void {
		if (this.currentState !== "ready") {
			throw new Error(`Cannot ${action} while SandblasterRuntime state is '${this.currentState}'. Call compile() first.`);
		}
	}

	private bufferUsage(buffer: RuntimeBuffer): number {
		let usage = USAGE_COPY_DST | (buffer.option?.usage ?? 0);
		if (buffer.option?.readback === true) usage |= USAGE_COPY_SRC;
		for (const program of this.artifact.programs) {
			for (const binding of program.bindings) {
				if (binding.resourceId !== buffer.resourceId) continue;
				usage |= binding.buffer.type === "uniform" ? USAGE_UNIFORM : USAGE_STORAGE;
			}
		}
		return usage;
	}

	private bufferIdentity(buffer: GPUBuffer): number {
		const known = this.overrideBuffers.indexOf(buffer);
		if (known >= 0) return known;
		this.overrideBuffers.push(buffer);
		return this.overrideBuffers.length - 1;
	}

	private defaultEntry(binding: RuntimeBinding): GPUBindGroupEntry {
		return bufferEntry(binding.binding, this.resourceById(binding.resourceId).gpu, binding.offset, binding.size);
	}

	private createGroup(
		program: RuntimeComputeProgram,
		group: RuntimeGroupPlan,
		overrides: readonly RuntimeResourceOverride[],
	): GPUBindGroup {
		const entries: GPUBindGroupEntry[] = [];
		for (const binding of group.bindings) {
			let override: RuntimeResourceOverride | undefined;
			for (const candidate of overrides) if (candidate.name === binding.name) override = candidate;
			entries.push(override === undefined
				? this.defaultEntry(binding)
				: bufferEntry(
					binding.binding,
					override.buffer,
					override.offset ?? binding.offset,
					override.size ?? binding.size,
				));
		}
		return this.device.createBindGroup({
			label: `${program.label}-group-${group.index}-runtime`,
			layout: group.layout,
			entries,
		});
	}

	private emptyBindGroupLayout(device: GPUDevice): GPUBindGroupLayout {
		let layout = this.emptyLayout;
		if (layout === undefined) {
			layout = device.createBindGroupLayout({ label: "sandblaster-empty-group", entries: [] });
			this.emptyLayout = layout;
		}
		return layout;
	}

	private async compileProgram(device: GPUDevice, program: RuntimeComputeProgram): Promise<RuntimeProgramResult> {
		const manifest = program.manifest;
		const label = manifest.label;
		const failure = (message: string, diagnostics: RuntimeDiagnostic[]): RuntimeProgramResult =>
			({ label, status: "failed", message, diagnostics });
		try {
			const [wgX, wgY, wgZ] = manifest.workgroupSize;
			const limits = device.limits;
			if (wgX > limits.maxComputeWorkgroupSizeX || wgY > limits.maxComputeWorkgroupSizeY
				|| wgZ > limits.maxComputeWorkgroupSizeZ || wgX * wgY * wgZ > limits.maxComputeInvocationsPerWorkgroup) {
				return failure(`Workgroup size [${wgX}, ${wgY}, ${wgZ}] exceeds device limits.`, []);
			}

			let maxGroup = -1;
			for (const group of manifest.groups) if (group > maxGroup) maxGroup = group;
			if (maxGroup >= limits.maxBindGroups) {
				return failure(`Program '${label}' uses a bind group outside maxBindGroups=${limits.maxBindGroups}.`, []);
			}

			const layouts: GPUBindGroupLayout[] = [];
			const plans: RuntimeGroupPlan[] = [];
			for (let index = 0; index <= maxGroup; index++) {
				const bindings: RuntimeBinding[] = [];
				for (const binding of manifest.bindings) if (binding.group === index) bindings.push(binding);
				if (bindings.length === 0) {
					layouts.push(this.emptyBindGroupLayout(device));
					continue;
				}
				bindings.sort((a, b) => a.binding - b.binding);
				const layoutEntries: GPUBindGroupLayoutEntry[] = [];
				const groupEntries: GPUBindGroupEntry[] = [];
				for (const binding of bindings) {
					layoutEntries.push({
						binding: binding.binding,
						visibility: binding.visibility,
						buffer: {
							type: binding.buffer.type,
							hasDynamicOffset: binding.buffer.hasDynamicOffset,
							minBindingSize: binding.buffer.minBindingSize,
						},
					});
					groupEntries.push(this.defaultEntry(binding));
				}
				const layout = device.createBindGroupLayout({ label: `${label}-group-${index}`, entries: layoutEntries });
				layouts.push(layout);
				const group = device.createBindGroup({ label: `${label}-group-${index}`, layout, entries: groupEntries });
				plans.push(new RuntimeGroupPlan(index, bindings, layout, group));
			}

			const pipelineLayout = device.createPipelineLayout({ label: `${label}-layout`, bindGroupLayouts: layouts });
			const module = device.createShaderModule({ label, code: manifest.source });
			const info = await module.getCompilationInfo();
			const diagnostics: RuntimeDiagnostic[] = [];
			let errors = "";
			for (const message of info.messages) {
				diagnostics.push({
					type: message.type,
					message: message.message,
					lineNum: message.lineNum,
					linePos: message.linePos,
				});
				if (message.type === "error") errors += `\n[${message.lineNum}:${message.linePos}] ${message.message}`;
			}
			if (errors.length > 0) return failure(`WGSL compilation failed for '${label}':${errors}`, diagnostics);

			const pipeline = await device.createComputePipelineAsync({
				label: manifest.pipelineLabel.length > 0 ? manifest.pipelineLabel : label,
				layout: pipelineLayout,
				compute: { module, entryPoint: manifest.entryPoint },
			});
			program._compile(pipeline, plans);
			return { label, status: "compiled", message: "", diagnostics };
		} catch (error) {
			return failure(error instanceof Error ? error.message : "pipeline creation failed", []);
		}
	}

	private rollback(): void {
		for (const buffer of this.buffers) buffer._destroy();
		for (const program of this.programs) program._reset();
		this.gpuDevice = undefined;
		this.emptyLayout = undefined;
		this.currentState = "defining";
	}
}
