import {
	createRuntimeCodec,
	createInterpretedCodec,
	SchemaAnalyzer,
} from "@schema-pop/core";
import { type PopSchemaSettingsPartial, wgsl } from "@schema-pop/schema";
import type { Scope } from "arktype";
import { buildTypeAliasIndex, exportSurgicalScope, resolveNamedType } from "./arktype";
import { ComputeHandleImpl } from "./compute";
import { GPU_BUFFER_USAGE, alignTo } from "./gpu";
import { prunePlan, ShaderLinker } from "./linker";
import { RenderHandleImpl } from "./render";
import { BufferResourceImpl } from "./resource";
import { Samdoneter, type SamdoneterOptions } from "./samdoneter";
import type {
	AnyBufferResource,
	AnyComputeHandle,
	AnyRenderHandle,
	ArkType,
	ArtifactBufferOptions,
	BufferResource,
	CompileFailurePhase,
	CompiledBufferInfo,
	ComputeDispatch,
	ComputeHandle,
	ComputePassRunner,
	ComputeRunOptions,
	LinkedBindingManifest,
	LinkedBufferArtifact,
	LinkedComputeProgramArtifact,
	LinkedProgramArtifact,
	LinkedRenderProgramArtifact,
	ProgramCompileResult,
	RenderHandle,
	RenderPassRunner,
	RuntimeBufferBinding,
	SandblasterBufferDescriptor,
	SandblasterCommandEncoder,
	SandblasterCompileDescriptor,
	SandblasterCompileResult,
	SandblasterComputePipelineDescriptor,
	SandblasterArtifact,
	SandblasterFromArtifactOptions,
	SandblasterLinkResult,
	SandblasterOptions,
	SandblasterRenderPipelineDescriptor,
	SandblasterState,
	TypeCodecs,
	TypedBufferResource,
	ShaderDiagnostic,
	ShaderResources,
} from "./types";

type CompilableComputeProgram = LinkedComputeProgramArtifact & {
	handle: ComputeHandleImpl<any, any>;
};

type CompilableRenderProgram = LinkedRenderProgramArtifact & {
	handle: RenderHandleImpl<any, any, any, any, any>;
};

type CompilableProgram = CompilableComputeProgram | CompilableRenderProgram;

interface CompiledProgramBindings {
	pipelineLayout: GPUPipelineLayout;
	bindGroups: Map<number, GPUBindGroup>;
	bindGroupLayouts: Map<number, GPUBindGroupLayout>;
	module: GPUShaderModule;
	/** All diagnostics reported by getCompilationInfo() on success. */
	diagnostics: ShaderDiagnostic[];
}

/**
 * Internal error tagged with the compile phase it came from, so per-program
 * failures can be classified when aggregated. WGSL errors carry the full
 * diagnostic list; other phases carry a single synthesized diagnostic.
 */
class CompilePhaseError extends Error {
	constructor(
		readonly phase: CompileFailurePhase,
		message: string,
		readonly diagnostics: readonly ShaderDiagnostic[] = [],
	) {
		super(message);
		this.name = "CompilePhaseError";
	}
}

const now = (): number =>
	typeof performance !== "undefined" ? performance.now() : Date.now();

/** Manifest-derived binding layout for one program. See Sandblaster.bindPlan. */
interface BindPlan {
	bindingByName: Map<string, LinkedBindingManifest>;
	/** Sorted by binding index. */
	bindingsByGroup: Map<number, LinkedBindingManifest[]>;
	/** Only groups that actually take dynamic offsets appear here. */
	dynamicNamesByGroup: Map<number, string[]>;
}

const EMPTY_BINDINGS: readonly LinkedBindingManifest[] = [];

export class Sandblaster<$ extends object = object> {
	/**
	 * The owning scope's bound parser. Artifact-backed engines have no scope —
	 * see fromArtifact() — and throw on access.
	 */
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
	private loadedArtifact: SandblasterArtifact | undefined;
	private readonly runtimeBufferIds = new WeakMap<GPUBuffer, number>();
	private nextRuntimeBufferId = 0;
	private readonly bindPlans = new WeakMap<object, BindPlan>();
	private readonly resourcesById = new Map<number, BufferResourceImpl<any>>();
	/** Optional pass-timing probe. Undefined is the uninstrumented fast path. */
	private samdoneter: Samdoneter | undefined;

	private constructor(
		/** Undefined on an artifact-backed engine. */
		readonly scope: Scope<$> | undefined,
		readonly options: SandblasterOptions = {},
	) {
		// Every scope-dependent entry point is refused rather than half-working,
		// so an artifact-backed engine never reaches into arktype by accident.
		const unavailable = (member: string) => () => {
			throw new Error(
				`engine.${member}() is unavailable: this engine was created from a linked artifact and owns no ArkType scope.`,
			);
		};
		this.type = (scope?.type ?? unavailable("type")) as Scope<$>["type"];
		this.define = (scope?.define ?? unavailable("define")) as Scope<$>["define"];
		this.aliases = scope ? buildTypeAliasIndex(scope) : undefined;
	}

	static blank(){
		return this.create(wgsl);
	}

	static create<const $ extends object>(
		scope: Scope<$>,
		options: SandblasterOptions = {},
	): Sandblaster<$> {
		return new Sandblaster(scope, options);
	}

	/**
	 * Rebuild a compilable engine directly from a linked artifact.
	 *
	 * `deserialize()` binds an artifact onto resources and programs that were
	 * declared again at runtime, which means parsing the whole schema through
	 * arktype at startup only to throw the result away — the artifact already
	 * holds every layout plan, binding manifest and WGSL string. This creates
	 * the resources and program handles *from* the artifact instead, so a
	 * statically built application never constructs a scope at all.
	 *
	 * Type parameters cannot survive serialization, so handles come back
	 * untyped; look them up with `resource()`, `computeProgram()` and
	 * `renderProgram()`.
	 *
	 * The artifact carries no runtime-only buffer fields (labels, initial
	 * values, readback, external buffers). Supply them through
	 * `options.buffers`, keyed by artifact label or resource id.
	 */
	static fromArtifact(
		serialized: SandblasterArtifact | string | object,
		options: SandblasterFromArtifactOptions = {},
	): Sandblaster<{}> {
		const { buffers: bufferOptions, ...engineOptions } = options;
		const engine = new Sandblaster<{}>(undefined, engineOptions);
		const value: unknown = typeof serialized === "string"
			? JSON.parse(serialized)
			: serialized;
		const artifact = engine.validateArtifact(value);
		engine.adoptArtifact(artifact, bufferOptions ?? {});
		return engine;
	}

	/**
	 * Create resources and program handles from a validated artifact. Ids are
	 * taken from the artifact so the manifests keep resolving against them.
	 */
	private adoptArtifact(
		artifact: SandblasterArtifact,
		bufferOptions: Readonly<Record<string, ArtifactBufferOptions>>,
	): void {
		const claimed = new Set<string>();
		for (const linked of artifact.buffers) {
			const byLabel = linked.label !== undefined
				? bufferOptions[linked.label]
				: undefined;
			const byId = bufferOptions[String(linked.resourceId)];
			if (byLabel && byId) {
				throw new Error(
					`Buffer options for '${linked.label}' were given twice, by label and by resource id ${linked.resourceId}.`,
				);
			}
			if (linked.label !== undefined && byLabel) claimed.add(linked.label);
			if (byId) claimed.add(String(linked.resourceId));

			const overrides = byLabel ?? byId ?? {};
			const resource = new BufferResourceImpl(
				linked.resourceId,
				// No ArkType: the physical layout is already decided by the plan.
				undefined,
				{
					...(linked.label !== undefined ? { label: linked.label } : {}),
					...overrides,
					// Physical facts belong to the artifact, and bindArtifact()
					// checks them, so they are restated rather than accepted.
					count: linked.count,
					representation: linked.representation,
				},
				linked.typeName,
			);
			this.resources.push(resource);
			this.resourcesById.set(resource.id, resource);
			this.nextResourceId = Math.max(this.nextResourceId, linked.resourceId + 1);
		}

		// A key that matched nothing is a typo, and silently dropping a readback
		// or an initial value would surface much later as wrong pixels.
		for (const key of Object.keys(bufferOptions)) {
			if (!claimed.has(key)) {
				throw new Error(
					`Buffer options key '${key}' matches no artifact buffer label or resource id.`,
				);
			}
		}

		for (const program of artifact.programs) {
			if (program.kind === "compute") {
				const handle = new ComputeHandleImpl(program.manifest.id, undefined);
				handle._link(program.source, program.manifest);
				this.computePrograms.push(handle);
			} else {
				const handle = new RenderHandleImpl(program.manifest.id, undefined);
				handle._link(program.source, program.manifest);
				this.renderPrograms.push(handle);
			}
			this.nextProgramId = Math.max(this.nextProgramId, program.manifest.id + 1);
		}

		this.loadedArtifact = artifact;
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

	/**
	 * The owning scope, for the paths that genuinely need one. An artifact-backed
	 * engine has none: its definitions were resolved at build time and re-adding
	 * any would desynchronize the ids the manifests bind against.
	 */
	private requireScope(action: string): Scope<$> {
		if (!this.scope) {
			throw new Error(
				`Cannot ${action}: this engine was created from a linked artifact and owns no ArkType scope.`,
			);
		}
		return this.scope;
	}

	/**
	 * Look up a buffer resource by artifact label or numeric resource id.
	 *
	 * The record type is the caller's to supply, since an artifact carries no
	 * type parameters. Generating it alongside the codec — `exportPlan(plan,
	 * "ts")` for the interfaces, `exportPlan(plan, "ts:codec")` for the
	 * functions — restores full checking on write() and readback().
	 */
	resource<V = any>(key: string | number): TypedBufferResource<V> {
		if (typeof key === "number") {
			const byId = this.resourcesById.get(key)
				?? this.resources.find((candidate) => candidate.id === key);
			if (!byId) throw new Error(`No buffer resource with id ${key}.`);
			return byId;
		}
		const matches = this.resources.filter(
			(candidate) => candidate.descriptor.label === key,
		);
		if (matches.length === 0) throw new Error(`No buffer resource labelled '${key}'.`);
		if (matches.length > 1) {
			throw new Error(
				`${matches.length} buffer resources are labelled '${key}'; look them up by resource id instead.`,
			);
		}
		return matches[0]!;
	}

	/** Look up a compute program by its linked label. */
	computeProgram(label: string): AnyComputeHandle {
		const matches = this.computePrograms.filter(
			(handle) => handle.manifest.label === label,
		);
		if (matches.length === 0) throw new Error(`No compute program labelled '${label}'.`);
		if (matches.length > 1) {
			throw new Error(`${matches.length} compute programs are labelled '${label}'.`);
		}
		return matches[0]!;
	}

	/** Look up a render program by its linked label. */
	renderProgram(label: string): AnyRenderHandle {
		const matches = this.renderPrograms.filter(
			(handle) => handle.manifest.label === label,
		);
		if (matches.length === 0) throw new Error(`No render program labelled '${label}'.`);
		if (matches.length > 1) {
			throw new Error(`${matches.length} render programs are labelled '${label}'.`);
		}
		return matches[0]!;
	}

	buffer<const T extends ArkType<$>>(
		type: T,
		descriptor: SandblasterBufferDescriptor<T> = {},
	): BufferResource<T> {
		this.requireScope("define a buffer");
		this.assertDefining("define a buffer");
		this.invalidateLinkState();
		const id = this.nextResourceId++;
		const resource = new BufferResourceImpl(
			id,
			type,
			{
				...descriptor,
				// Native is the default; bitpacking is opt-in via the per-buffer
				// `representation` or the legacy global `autoPack: true` toggle.
				representation: descriptor.representation
					?? (this.options.autoPack === true ? "packed" : "native"),
			},
			this.nameForBuffer(id, type),
		);
		this.resources.push(resource);
		return resource;
	}

	/**
	 * Resolve the schema root name for a buffer type. Named scope types pass
	 * through; anonymous inline types get an internal key (`_buffer_<id>`) that
	 * is only used as the plan/WGSL identifier and is never user-visible.
	 */
	private nameForBuffer(id: number, type: ArkType<$>): string {
		if (!this.aliases) return `_buffer_${id}`;
		try {
			return resolveNamedType(type, this.aliases);
		} catch {
			return `_buffer_${id}`;
		}
	}

	compute<
		const P extends ArkType | undefined = undefined,
		const R extends ShaderResources = {},
	>(
		descriptor: SandblasterComputePipelineDescriptor<P, R>,
	): ComputeHandle<P, R> {
		this.requireScope("define a compute program");
		this.assertDefining("define a compute program");
		this.invalidateLinkState();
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
		this.requireScope("define a render program");
		this.assertDefining("define a render program");
		this.invalidateLinkState();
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
		const scope = this.requireScope("link");
		const aliases = this.aliases!;
		const schema = {
			...this.options.schema,
			...options.schema,
		};
		const linker = new ShaderLinker(scope, aliases, { schema });
		const linkedPrograms = linker.link(this.computePrograms, this.renderPrograms);
		const buffers = this.resources.map((resource) =>
			this.linkBuffer(resource, schema)
		);
		this.loadedArtifact = undefined;
		this.lastLink = { buffers, programs: linkedPrograms.programs };
		return this.lastLink;
	}

	/** Serialize a linked engine into the stable JSON artifact consumed by deserialize(). */
	serialize(
		link?: SandblasterLinkResult,
		space?: string | number,
	): string {
		if (this.currentState === "destroyed") {
			throw new Error("Cannot serialize a destroyed Sandblaster instance.");
		}
		const artifact = link
			? this.artifactFromLink(link)
			: this.loadedArtifact
				?? this.artifactFromLink(this.lastLink ?? this.link());
		return JSON.stringify(artifact, null, space);
	}

	/**
	 * Load a build-time artifact and bind it to the resources/program handles
	 * already defined on this engine. compile() will skip linking entirely.
	 */
	deserialize(serialized: string | object): SandblasterArtifact {
		if (!this.scope) {
			throw new Error(
				"This engine already carries a linked artifact from fromArtifact(); create another one to load a different artifact.",
			);
		}
		this.assertDefining("deserialize a linked artifact");
		const value: unknown = typeof serialized === "string"
			? JSON.parse(serialized)
			: serialized;
		const artifact = this.validateArtifact(value);
		this.bindArtifact(artifact);
		this.loadedArtifact = artifact;
		this.lastLink = undefined;
		return artifact;
	}

	/**
	 * Compile every defined program and return an aggregated report. Per-program
	 * failures (WGSL diagnostics, validation, pipeline creation) are collected
	 * instead of stopping at the first one. Fatal errors that prevent
	 * compilation entirely (device acquisition, linking, buffer materialization)
	 * still throw. Any program failure rolls back the whole engine: state
	 * returns to 'defining' and all GPU objects are destroyed; the returned
	 * report is then purely informational.
	 */
	async compile(
		descriptor: SandblasterCompileDescriptor = {},
	): Promise<SandblasterCompileResult> {
		this.assertDefining("compile");
		this.currentState = "compiling";
		const startedAt = now();
		const {
			adapter: adapterOptions,
			device: suppliedDevice,
			schema,
			codec,
			codecs,
			// Superseded by per-buffer `representation`; kept for API compatibility.
			autoPack,
			...deviceDescriptor
		} = descriptor;
		void autoPack;

		const createdResources: BufferResourceImpl<any>[] = [];
		try {
			const artifact = this.loadedArtifact ?? this.artifactFromLink(this.link({
				...(schema !== undefined ? { schema } : {}),
			}));
			this.bindArtifact(artifact);
			const linkedPrograms = this.resolveArtifactPrograms(artifact);
			const buffersById = new Map(
				artifact.buffers.map((buffer) => [buffer.resourceId, buffer]),
			);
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

			const effectiveCodec = codec ?? this.options.codec ?? "jit";
			const generatedCodecs = codecs ?? this.options.codecs;
			const usageByResource = this.collectBufferUsages(artifact);
			for (const resource of this.resources) {
				const linkedBuffer = buffersById.get(resource.id);
				if (!linkedBuffer) {
					throw new Error(`Linked artifact is missing buffer ${resource.id}.`);
				}
				createdResources.push(resource);
				this.materializeBuffer(
					generatedCodecs,
					device,
					resource,
					linkedBuffer,
					usageByResource.get(resource.id) ?? 0,
					effectiveCodec,
				);
			}

			// Compile every program; failures are aggregated, not thrown.
			const programs: ProgramCompileResult[] = [];
			for (const linked of linkedPrograms) {
				programs.push(
					linked.kind === "compute"
						? await this.tryCompileComputeProgram(device, linked)
						: await this.tryCompileRenderProgram(device, linked),
				);
			}
			const failed = programs.reduce(
				(count, program) => count + (program.status === "failed" ? 1 : 0),
				0,
			);
			const result: SandblasterCompileResult = {
				status: failed === 0
					? "ok"
					: failed === programs.length
						? "failed"
						: "partial",
				total: programs.length,
				ok: programs.length - failed,
				failed,
				programs,
				elapsedMs: now() - startedAt,
			};

			if (result.failed > 0) {
				// Full rollback, matching the previous throw behavior. The engine
				// returns to 'defining' and can be compiled again.
				this.rollbackCompile(createdResources);
			} else {
				this.currentState = "ready";
			}
			return result;
		} catch (error) {
			this.rollbackCompile(createdResources);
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
		// Uninstrumented: this path owns its whole submission, but the probe's
		// window is opened and resolved by submit(), not here.
		this.encodePass(encoder, callback, descriptor, false);
		device.queue.submit([encoder.finish()]);
	}

	/**
	 * Encode one compute pass into a command encoder the caller owns.
	 *
	 * For mixed pipelines, where Sandblaster programs share a command buffer
	 * with hand-written or legacy WebGPU code. The engine never calls `finish()`
	 * or `queue.submit()` on that encoder — recording, ordering and submission
	 * stay with its owner.
	 *
	 * An attached probe still decorates the pass descriptor, but its measurement
	 * window is not managed here: call `probe.beginFrame()` before recording and
	 * `probe.resolve(encoder)` after the last pass and before `finish()`.
	 */
	encodeComputePass(
		encoder: GPUCommandEncoder,
		callback: (pass: ComputePassRunner) => void,
		descriptor: GPUComputePassDescriptor = {},
	): void {
		this.assertReady("encode a compute pass");
		this.encodePass(encoder, callback, descriptor, true);
	}

	/** Shared recording core: one begin/end pair around the standard runner. */
	private encodePass(
		encoder: GPUCommandEncoder,
		callback: (pass: ComputePassRunner) => void,
		descriptor: GPUComputePassDescriptor,
		instrument: boolean,
	): void {
		const pass = encoder.beginComputePass(
			instrument
				? this.samdoneter?._decorate(descriptor, "compute") ?? descriptor
				: descriptor,
		);
		callback(this.createComputePassRunner(pass));
		pass.end();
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
		// With no probe attached this is a nullish check and the descriptor is
		// forwarded unchanged, so the emitted command stream is identical.
		this.samdoneter?.beginFrame();
		const encoder: SandblasterCommandEncoder = {
			gpu,
			compute: (passDescriptor, passCallback) => {
				this.encodePass(gpu, passCallback, passDescriptor, true);
			},
			render: (passDescriptor, passCallback) => {
				const pass = gpu.beginRenderPass(
					this.samdoneter?._decorate(passDescriptor, "render") ?? passDescriptor,
				);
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
		// Resolving must be encoded after every pass has been recorded, and
		// before the command buffer is finished.
		this.samdoneter?.resolve(gpu);
		device.queue.submit([gpu.finish()]);
	}

	/**
	 * Attach a GPU pass-timing probe, or return null when the device was not
	 * created with the `timestamp-query` feature.
	 *
	 * Profiling is opt-in and detachable by design: an attached probe only adds
	 * a timestampWrites entry to each compute pass descriptor, and detaching
	 * restores the original command stream exactly.
	 */
	attachSamdoneter(options: SamdoneterOptions = {}): Samdoneter | null {
		this.assertReady("attach a probe");
		this.samdoneter?.destroy();
		this.samdoneter = Samdoneter.create(this.device, options) ?? undefined;
		return this.samdoneter ?? null;
	}

	detachSamdoneter(): void {
		this.samdoneter?.destroy();
		this.samdoneter = undefined;
	}

	destroy(): void {
		if (this.currentState === "destroyed") return;
		this.detachSamdoneter();
		for (const program of this.computePrograms) program._destroy();
		for (const program of this.renderPrograms) program._destroy();
		for (const resource of this.resources) resource._destroy();
		this.gpuDevice = undefined;
		this.emptyBindGroupLayout = undefined;
		this.lastLink = undefined;
		this.loadedArtifact = undefined;
		this.currentState = "destroyed";
	}

	private createComputePassRunner(pass: GPUComputePassEncoder): ComputePassRunner {
		const maxDimension = this.device.limits.maxComputeWorkgroupsPerDimension;
		return {
			gpu: pass,
			run: (rawProgram, dispatch, options) => {
				const program = rawProgram as ComputeHandleImpl<any, any>;
				pass.setPipeline(program.pipeline);
				this.bindComputeGroups(
					pass,
					program,
					options as ComputeRunOptions<any> | undefined,
				);
				this.dispatch(pass, program, dispatch, maxDimension);
			},
		};
	}

	private bindComputeGroups(
		pass: GPUComputePassEncoder,
		program: ComputeHandleImpl<any, any>,
		options: ComputeRunOptions<any> | undefined,
	): void {
		const resourceOverrides = options?.resources as
			| Record<string, RuntimeBufferBinding | undefined>
			| undefined;
		const dynamicOffsets = options?.dynamicOffsets as
			| Record<string, GPUBufferDynamicOffset | undefined>
			| undefined;
		// Everything derivable from the manifest is computed once per program.
		// This runs per dispatch, and a decode step issues a few hundred of
		// them, so rebuilding the name/group maps and re-sorting each time was
		// pure overhead on the hot path.
		const plan = this.bindPlan(program);
		const bindingByName = plan.bindingByName;

		for (const name of Object.keys(resourceOverrides ?? {})) {
			if (!bindingByName.has(name)) {
				throw new Error(
					`Program '${program.manifest.label}' has no buffer resource named '${name}'.`,
				);
			}
		}
		for (const name of Object.keys(dynamicOffsets ?? {})) {
			const binding = bindingByName.get(name);
			if (!binding) {
				throw new Error(
					`Program '${program.manifest.label}' has no buffer resource named '${name}'.`,
				);
			}
			if (!binding.buffer.hasDynamicOffset) {
				throw new Error(
					`Resource '${name}' on '${program.manifest.label}' does not declare hasDynamicOffset.`,
				);
			}
		}

		for (const [group, defaultBindGroup] of program._getBindGroups()) {
			const groupBindings = plan.bindingsByGroup.get(group) ?? EMPTY_BINDINGS;
			const hasOverrides = resourceOverrides !== undefined && groupBindings.some(
				(binding) => resourceOverrides[binding.name] !== undefined,
			);

			let bindGroup = defaultBindGroup;
			if (hasOverrides) {
				const layout = program._getBindGroupLayout(group);
				if (!layout) {
					throw new Error(
						`Program '${program.manifest.label}' is missing compiled layout for group ${group}.`,
					);
				}
				const entries: GPUBindGroupEntry[] = groupBindings.map((binding) => {
					const override = resourceOverrides?.[binding.name];
					const gpuBinding = override === undefined
						? this.defaultGpuBufferBinding(binding)
						: this.runtimeGpuBufferBinding(override, binding.resourceBinding);
					return { binding: binding.binding, resource: gpuBinding };
				});
				const key = this.computeBindGroupCacheKey(group, entries);
				bindGroup = program._getOverrideBindGroup(key) ?? this.device.createBindGroup({
					label: `${program.manifest.label}-group-${group}-runtime`,
					layout,
					entries,
				});
				program._setOverrideBindGroup(key, bindGroup);
			}

			// Which bindings take a dynamic offset is fixed by the manifest;
			// only the values change, so the common no-offset group binds
			// without allocating anything.
			const dynamicNames = plan.dynamicNamesByGroup.get(group);
			if (dynamicNames === undefined) {
				pass.setBindGroup(group, bindGroup);
			} else {
				const offsets = dynamicNames.map((name) => dynamicOffsets?.[name] ?? 0);
				pass.setBindGroup(group, bindGroup, offsets);
			}
		}
	}

	/**
	 * Manifest-derived binding layout, memoized per program.
	 *
	 * Pure function of program.manifest, but it used to be recomputed on every
	 * dispatch. Groups are pre-sorted by binding index, and a group with no
	 * dynamic offsets is simply absent from dynamicNamesByGroup.
	 */
	private bindPlan(program: ComputeHandleImpl<any, any>): BindPlan {
		const cached = this.bindPlans.get(program);
		if (cached) return cached;

		const bindingByName = new Map<string, LinkedBindingManifest>();
		const bindingsByGroup = new Map<number, LinkedBindingManifest[]>();
		for (const binding of program.manifest.bindings) {
			bindingByName.set(binding.name, binding);
			const list = bindingsByGroup.get(binding.group);
			if (list) list.push(binding);
			else bindingsByGroup.set(binding.group, [binding]);
		}
		const dynamicNamesByGroup = new Map<number, string[]>();
		for (const [group, list] of bindingsByGroup) {
			list.sort((a, b) => a.binding - b.binding);
			const dynamic = list
				.filter((binding) => binding.buffer.hasDynamicOffset)
				.map((binding) => binding.name);
			if (dynamic.length > 0) dynamicNamesByGroup.set(group, dynamic);
		}

		const plan: BindPlan = { bindingByName, bindingsByGroup, dynamicNamesByGroup };
		this.bindPlans.set(program, plan);
		return plan;
	}

	private defaultGpuBufferBinding(binding: LinkedBindingManifest): GPUBufferBinding {
		let resource = this.resourcesById.get(binding.resourceId);
		if (!resource) {
			// Lazily indexed: resources are fixed once compiled, and this path
			// is hit per binding whenever a dispatch overrides anything.
			for (const candidate of this.resources) this.resourcesById.set(candidate.id, candidate);
			resource = this.resourcesById.get(binding.resourceId);
		}
		if (!resource) throw new Error(`Missing resource ${binding.resourceId}.`);
		return {
			buffer: resource.gpu,
			...(binding.resourceBinding ?? {}),
		};
	}

	private runtimeGpuBufferBinding(
		value: RuntimeBufferBinding,
		fallback: Omit<GPUBufferBinding, "buffer"> | undefined,
	): GPUBufferBinding {
		if ("kind" in value && value.kind === "buffer") {
			return { buffer: value.gpu, ...(fallback ?? {}) };
		}
		if ("buffer" in value) {
			return { ...(fallback ?? {}), ...value };
		}
		return { buffer: value as GPUBuffer, ...(fallback ?? {}) };
	}

	private computeBindGroupCacheKey(
		group: number,
		entries: readonly GPUBindGroupEntry[],
	): string {
		return `${group}|${entries.map((entry) => {
			const resource = entry.resource as GPUBufferBinding;
			const id = this.runtimeBufferIdentity(resource.buffer);
			return `${entry.binding}:${id}:${String(resource.offset ?? 0)}:${String(resource.size ?? "")}`;
		}).join("|")}`;
	}

	private runtimeBufferIdentity(buffer: GPUBuffer): number {
		let id = this.runtimeBufferIds.get(buffer);
		if (id === undefined) {
			id = this.nextRuntimeBufferId++;
			this.runtimeBufferIds.set(buffer, id);
		}
		return id;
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

	private linkBuffer(
		resource: BufferResourceImpl<any>,
		schema: PopSchemaSettingsPartial,
	): LinkedBufferArtifact {
		const typeName = resource.typeName;
		const count = resource.descriptor.count ?? 1;
		if (!Number.isInteger(count) || count <= 0) {
			throw new Error(`Buffer count must be a positive integer, got ${count}.`);
		}
		const module = exportSurgicalScope(
			[{ name: typeName, instance: resource.type }],
			this.requireScope("link a buffer"),
			this.aliases!,
		);
		const result = new SchemaAnalyzer().analyze(module as any, {
			...schema,
			layout: "std430",
			mode: "binary",
			// The declaration form (struct vs words) does not have to match the
			// byte layout — an adopted buffer may be declared natively while its
			// bytes were packed by whoever wrote them. Per-buffer opt-in wins.
			autoPack: resource.descriptor.autoPack
				?? schema.autoPack
				?? resource.representation === "packed",
		});
		if (result.errors?.length) {
			throw new Error(
				`Schema analysis failed for buffer '${resource.descriptor.label ?? typeName}': ${result.errors.join("; ")}`,
			);
		}
		return {
			kind: "buffer",
			resourceId: resource.id,
			// Recorded so fromArtifact() can address this buffer by name.
			...(resource.descriptor.label !== undefined
				? { label: resource.descriptor.label }
				: {}),
			typeName,
			representation: resource.representation,
			count,
			plan: prunePlan(result.plan, [typeName]),
		};
	}

	private artifactFromLink(link: SandblasterLinkResult): SandblasterArtifact {
		return {
			format: "sandblaster",
			version: 1,
			buffers: link.buffers,
			programs: link.programs.map((program): LinkedProgramArtifact =>
				program.kind === "compute"
					? {
						kind: "compute",
						label: program.label,
						manifest: program.manifest,
						source: program.source,
						pipeline: program.pipeline,
					}
					: {
						kind: "render",
						label: program.label,
						manifest: program.manifest,
						source: program.source,
						pipeline: program.pipeline,
					}
			),
		};
	}

	private validateArtifact(value: unknown): SandblasterArtifact {
		if (!value || typeof value !== "object") {
			throw new Error("Invalid Sandblaster artifact: expected an object.");
		}
		const artifact = value as Partial<SandblasterArtifact>;
		if (artifact.format !== "sandblaster") {
			throw new Error("Invalid Sandblaster artifact format.");
		}
		if (artifact.version !== 1) {
			throw new Error(`Unsupported Sandblaster artifact version '${String(artifact.version)}'.`);
		}
		if (!Array.isArray(artifact.buffers) || !Array.isArray(artifact.programs)) {
			throw new Error("Invalid Sandblaster artifact: buffers and programs must be arrays.");
		}
		for (const buffer of artifact.buffers) {
			if (!buffer || buffer.kind !== "buffer" || !Number.isInteger(buffer.resourceId)
				|| typeof buffer.typeName !== "string" || !Number.isInteger(buffer.count)
				|| !buffer.plan || !Array.isArray(buffer.plan.types)) {
				throw new Error("Invalid Sandblaster artifact buffer entry.");
			}
		}
		for (const program of artifact.programs) {
			if (!program || (program.kind !== "compute" && program.kind !== "render")
				|| typeof program.source !== "string" || !program.manifest
				|| program.manifest.kind !== program.kind
				|| !Number.isInteger(program.manifest.id) || !program.pipeline) {
				throw new Error("Invalid Sandblaster artifact program entry.");
			}
		}
		return artifact as SandblasterArtifact;
	}

	private bindArtifact(artifact: SandblasterArtifact): void {
		if (artifact.buffers.length !== this.resources.length) {
			throw new Error(
				`Sandblaster artifact defines ${artifact.buffers.length} buffers, but runtime defines ${this.resources.length}.`,
			);
		}
		const buffersById = new Map(artifact.buffers.map((buffer) => [buffer.resourceId, buffer]));
		for (const resource of this.resources) {
			const linked = buffersById.get(resource.id);
			if (!linked) throw new Error(`Sandblaster artifact is missing buffer ${resource.id}.`);
			const count = resource.descriptor.count ?? 1;
			if (linked.typeName !== resource.typeName
				|| linked.representation !== resource.representation
				|| linked.count !== count) {
				throw new Error(
					`Sandblaster artifact buffer ${resource.id} does not match the runtime definition.`,
				);
			}
		}

		const handles = new Map<number, ComputeHandleImpl<any, any> | RenderHandleImpl<any, any, any, any, any>>();
		for (const handle of this.computePrograms) handles.set(handle.id, handle);
		for (const handle of this.renderPrograms) handles.set(handle.id, handle);
		if (artifact.programs.length !== handles.size) {
			throw new Error(
				`Sandblaster artifact defines ${artifact.programs.length} programs, but runtime defines ${handles.size}.`,
			);
		}
		for (const program of artifact.programs) {
			const handle = handles.get(program.manifest.id);
			if (!handle || handle.kind !== program.kind) {
				throw new Error(
					`Sandblaster artifact program ${program.manifest.id} does not match the runtime definition.`,
				);
			}
			if (program.kind === "compute") {
				(handle as ComputeHandleImpl<any, any>)._link(program.source, program.manifest);
			} else {
				(handle as RenderHandleImpl<any, any, any, any, any>)._link(program.source, program.manifest);
			}
		}
	}

	private resolveArtifactPrograms(artifact: SandblasterArtifact): CompilableProgram[] {
		const computeById = new Map(this.computePrograms.map((handle) => [handle.id, handle]));
		const renderById = new Map(this.renderPrograms.map((handle) => [handle.id, handle]));
		return artifact.programs.map((program) => {
			if (program.kind === "compute") {
				const handle = computeById.get(program.manifest.id);
				if (!handle) throw new Error(`Missing compute handle ${program.manifest.id}.`);
				return { ...program, handle };
			}
			const handle = renderById.get(program.manifest.id);
			if (!handle) throw new Error(`Missing render handle ${program.manifest.id}.`);
			return { ...program, handle };
		});
	}

	private collectBufferUsages(
		artifact: SandblasterArtifact,
	): Map<number, GPUBufferUsageFlags> {
		const usages = new Map<number, GPUBufferUsageFlags>();
		for (const resource of this.resources) {
			let usage = resource.descriptor.usage ?? 0;
			usage |= GPU_BUFFER_USAGE.COPY_DST;
			if (resource.descriptor.readback) usage |= GPU_BUFFER_USAGE.COPY_SRC;
			usages.set(resource.id, usage);
		}
		for (const program of artifact.programs) {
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

	private materializeBuffer(
		generatedCodecs: TypeCodecs | undefined,
		device: GPUDevice,
		resource: BufferResourceImpl<any>,
		linked: LinkedBufferArtifact,
		usage: GPUBufferUsageFlags,
		codecMode: "jit" | "interpreted",
	): void {
		const typeName = linked.typeName;
		const typePlan = linked.plan.types.find((type) => type.name === typeName);
		if (!typePlan) throw new Error(`Missing TypePlan for '${typeName}'.`);
		const count = linked.count;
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
		// A generated codec short-circuits plan-derived codec construction
		// entirely, which is what keeps a static build free of both the JIT
		// codec and the interpreter.
		const generated = generatedCodecs?.[typeName];
		const codec = generated ?? (codecMode === "interpreted"
			? createInterpretedCodec(linked.plan)
			: createRuntimeCodec(linked.plan)
		).get(typeName);
		if (!codec) {
			throw new Error(
				`No codec for schema type '${typeName}'. Supply one through options.codecs or let the engine derive it from the layout plan.`,
			);
		}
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

	private validateProgramGroups(device: GPUDevice, linked: CompilableProgram): void {
		if (linked.manifest.groups.some((group) => group >= device.limits.maxBindGroups)) {
			throw new CompilePhaseError(
				"validate",
				`Program '${linked.manifest.label}' uses a bind group outside maxBindGroups=${device.limits.maxBindGroups}.`,
			);
		}
		const counts = new Map<number, number>();
		for (const binding of linked.manifest.bindings) {
			counts.set(binding.group, (counts.get(binding.group) ?? 0) + 1);
		}
		for (const [group, count] of counts) {
			if (count > device.limits.maxBindingsPerBindGroup) {
				throw new CompilePhaseError(
					"validate",
					`Group ${group} has ${count} bindings, exceeding maxBindingsPerBindGroup=${device.limits.maxBindingsPerBindGroup}.`,
				);
			}
		}
	}

	private async createProgramBindings(
		device: GPUDevice,
		linked: CompilableProgram,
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
		const bindGroupLayouts = new Map<number, GPUBindGroupLayout>();

		// Bind group / pipeline layout creation failures are per-program
		// pipeline-phase failures, caught so the next program still compiles.
		let pipelineLayout: GPUPipelineLayout;
		let module: GPUShaderModule;
		try {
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
				bindGroupLayouts.set(groupIndex, layout);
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

			pipelineLayout = device.createPipelineLayout({
				label: `${linked.manifest.label}-layout`,
				bindGroupLayouts: layouts,
			});
			module = device.createShaderModule({
				label: linked.manifest.label,
				code: linked.source,
			});
		} catch (error) {
			if (error instanceof CompilePhaseError) throw error;
			throw new CompilePhaseError(
				"pipeline",
				error instanceof Error ? error.message : String(error),
			);
		}

		const compilationInfo = await module.getCompilationInfo();
		const diagnostics: ShaderDiagnostic[] = compilationInfo.messages.map((message) => ({
			type: message.type,
			message: message.message,
			lineNum: message.lineNum,
			linePos: message.linePos,
			offset: message.offset,
			length: message.length,
		}));
		const errors = diagnostics.filter((diagnostic) => diagnostic.type === "error");
		if (errors.length > 0) {
			const details = errors.map((error) =>
				`[${error.lineNum}:${error.linePos}] ${error.message}`,
			).join("\n");
			throw new CompilePhaseError(
				"wgsl",
				`WGSL compilation failed for '${linked.manifest.label}':\n${details}`,
				diagnostics,
			);
		}
		return { pipelineLayout, bindGroups, bindGroupLayouts, module, diagnostics };
	}

	/**
	 * Normalize any error thrown while compiling one program into the failure
	 * arm of ProgramCompileResult. Untyped errors (e.g. pipeline creation
	 * rejections) default to the pipeline phase.
	 */
	private programFailure(
		base: { id: number; kind: "compute" | "render"; label: string },
		linked: CompilableProgram,
		error: unknown,
	): ProgramCompileResult {
		const typed = error instanceof CompilePhaseError ? error : null;
		// Message-only phase errors (validate, layout creation) carry no
		// diagnostics, so synthesize one from the error message.
		const diagnostics: ShaderDiagnostic[] = typed
			? (typed.diagnostics.length > 0
				? [...typed.diagnostics]
				: [{ type: "error", message: typed.message }])
			: [{
				type: "error",
				message: error instanceof Error ? error.message : String(error),
			}];
		return {
			...base,
			status: "failed",
			phase: typed?.phase ?? "pipeline",
			source: linked.source,
			errors: diagnostics.filter((diagnostic) => diagnostic.type === "error"),
		};
	}

	/**
	 * Roll the engine back to 'defining' after a failed compile: all buffers
	 * and programs are destroyed and the device reference is dropped.
	 */
	private rollbackCompile(createdResources: readonly BufferResourceImpl<any>[]): void {
		for (const resource of createdResources) resource._destroy();
		for (const program of this.computePrograms) program._destroy();
		for (const program of this.renderPrograms) program._destroy();
		this.gpuDevice = undefined;
		// Drop layouts created from the discarded device so a retry cannot
		// reuse objects belonging to it.
		this.emptyBindGroupLayout = undefined;
		this.currentState = "defining";
	}


	private async tryCompileComputeProgram(
		device: GPUDevice,
		linked: CompilableComputeProgram,
	): Promise<ProgramCompileResult> {
		const handle = linked.handle as ComputeHandleImpl<any, any>;
		const base = {
			id: linked.manifest.id,
			kind: "compute" as const,
			label: linked.manifest.label,
		};
		try {
			const [wgX, wgY, wgZ] = linked.manifest.workgroupSize;
			if (wgX > device.limits.maxComputeWorkgroupSizeX
				|| wgY > device.limits.maxComputeWorkgroupSizeY
				|| wgZ > device.limits.maxComputeWorkgroupSizeZ
				|| wgX * wgY * wgZ > device.limits.maxComputeInvocationsPerWorkgroup) {
				throw new CompilePhaseError(
					"validate",
					`Workgroup size [${wgX}, ${wgY}, ${wgZ}] exceeds device limits.`,
				);
			}
			const compiled = await this.createProgramBindings(
				device,
				linked,
			);
			const pipeline = await device.createComputePipelineAsync({
				layout: compiled.pipelineLayout,
				...(linked.pipeline.label !== undefined
					? { label: linked.pipeline.label }
					: {}),
				compute: {
					module: compiled.module,
					entryPoint: linked.manifest.entryPoint,
					...(linked.pipeline.constants !== undefined
						? { constants: linked.pipeline.constants }
						: {}),
				},
			});
			handle._compile(pipeline, compiled.bindGroups, compiled.bindGroupLayouts);
			return { ...base, status: "compiled", diagnostics: compiled.diagnostics };
		} catch (error) {
			return this.programFailure(base, linked, error);
		}
	}

	private async tryCompileRenderProgram(
		device: GPUDevice,
		linked: CompilableRenderProgram,
	): Promise<ProgramCompileResult> {
		const handle = linked.handle as RenderHandleImpl<any, any, any, any, any>;
		const base = {
			id: linked.manifest.id,
			kind: "render" as const,
			label: linked.manifest.label,
		};
		try {
			const compiled = await this.createProgramBindings(device, linked);
			const descriptor = linked.pipeline;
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
			return { ...base, status: "compiled", diagnostics: compiled.diagnostics };
		} catch (error) {
			return this.programFailure(base, linked, error);
		}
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

	private invalidateLinkState(): void {
		this.lastLink = undefined;
		this.loadedArtifact = undefined;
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
