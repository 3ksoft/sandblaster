// WebGPU-shaped classes over the chg C shim (native/chg.c) for scriptc builds.
//
// Each class mirrors the subset of its W3C WebGPU counterpart that compute
// workloads and texture uploads use, closely enough that code written against
// GPUDevice, GPUBuffer, GPUTexture, ... compiles unchanged once globals.ts
// aliases those names to these classes.
// scriptc has no static representation for interface-typed values, so the
// aliases have to point at concrete classes rather than at an interface the
// classes implement.
//
// Deliberate differences from the JS API, all forced by what scriptc can
// represent:
//  - getMappedRange() returns a Uint8Array copy of the range instead of an
//    ArrayBuffer (scriptc has no free-standing ArrayBuffer values). Code that
//    reads mapped data portably wraps the result in `new Uint8Array(...)`.
//  - queue.writeBuffer() takes a Uint8Array. scriptc cannot narrow a union of
//    typed arrays, so there is no single signature for all of them; shared
//    code passes bytes (browsers and the `webgpu` addon accept those too).
//  - Images come from decodeImage(bytes) (PNG, JPEG, WebP) instead of
//    createImageBitmap(), and copyExternalImageToTexture() writes their RGBA8
//    bytes as they are, so it accepts only rgba8unorm and rgba8unorm-srgb
//    destinations.
//  - texture.createView() returns the same view for equal descriptors, so
//    per-frame calls do not accumulate native objects.
//  - Promises resolve immediately: the shim completes every async operation
//    before returning.
import {
  chgAdapterFeatures,
  chgAdapterInfo,
  chgAdapterInfoNumber,
  chgAdapterLimit,
  chgAdapterRequestDevice,
  chgBglBuffer,
  chgBglSampler,
  chgBglStorageTexture,
  chgBglTexture,
  chgBindGroupBuffer,
  chgBindGroupSampler,
  chgBindGroupTextureView,
  chgBufferDestroy,
  chgBufferMap,
  chgBufferReadMapped,
  chgBufferUnmap,
  chgBufferWriteMapped,
  chgComputePipelineGetBindGroupLayout,
  chgConstantPush,
  chgCopyBuffer,
  chgCopyExtent,
  chgCopyTexture,
  chgDeviceCreateBindGroup,
  chgDeviceCreateBindGroupLayout,
  chgDeviceCreateBuffer,
  chgDeviceCreateCommandEncoder,
  chgDeviceCreateComputePipeline,
  chgDeviceCreatePipelineLayout,
  chgDeviceCreateQuerySet,
  chgDeviceCreateSampler,
  chgDeviceCreateShaderModule,
  chgDeviceCreateTexture,
  chgDeviceDestroy,
  chgDeviceFeatures,
  chgDeviceGetQueue,
  chgDeviceLimit,
  chgDevicePopErrorScope,
  chgDevicePushErrorScope,
  chgDynamicOffsetPush,
  chgEncoderBeginComputePass,
  chgEncoderClearBuffer,
  chgEncoderCopyBufferToBuffer,
  chgEncoderCopyBufferToTexture,
  chgEncoderCopyTextureToBuffer,
  chgEncoderCopyTextureToTexture,
  chgEncoderFinish,
  chgEncoderResolveQuerySet,
  chgImageDecode,
  chgImageFree,
  chgImageHeight,
  chgImageRead,
  chgImageWidth,
  chgLastError,
  chgPassDispatch,
  chgPassDispatchIndirect,
  chgPassEnd,
  chgPassSetBindGroup,
  chgPassSetPipeline,
  chgPipelineLayoutPush,
  chgQuerySetDestroy,
  chgQueueSubmit,
  chgQueueWorkDone,
  chgQueueWriteBuffer,
  chgQueueWriteImage,
  chgQueueWriteTexture,
  chgRelease,
  chgRequestAdapter,
  chgRequestFeature,
  chgRequestLimit,
  chgShaderCompilationInfo,
  chgSubmitPush,
  chgTakeErrors,
  chgTextureCreateView,
  chgTextureDestroy,
  chgTextureViewFormatPush,
} from "./ffi.generated.ts";
import {
  addressModeValue,
  compareFunctionValue,
  filterModeValue,
  samplerBindingTypeValue,
  storageTextureAccessValue,
  textureAspectValue,
  textureDimensionValue,
  textureFormatValue,
  textureSampleTypeValue,
  textureViewDimensionValue,
  type AddressMode,
  type CompareFunction,
  type FilterMode,
  type MipmapFilterMode,
  type SamplerBindingType,
  type StorageTextureAccess,
  type TextureAspect,
  type TextureDimension,
  type TextureSampleType,
  type TextureViewDimension,
} from "./enums.ts";
import { MapMode } from "./flags.ts";

// chg_release kinds (native/chg.c).
const RELEASE_BUFFER = 3;
const RELEASE_QUERY_SET = 9;

// WGPU_COPY_STRIDE_UNDEFINED, WGPU_MIP_LEVEL_COUNT_UNDEFINED and
// WGPU_ARRAY_LAYER_COUNT_UNDEFINED.
const UNDEFINED_U32 = 0xffffffff;

// ---------------------------------------------------------------------------
// String enums <-> webgpu.h values

export type PowerPreference = "low-power" | "high-performance";
export type BufferBindingType = "uniform" | "storage" | "read-only-storage";
export type ErrorFilter = "validation" | "out-of-memory" | "internal";
export type ErrorType = "validation" | "out-of-memory" | "internal" | "unknown";
export type QueryType = "occlusion" | "timestamp";
export type BufferMapState = "unmapped" | "pending" | "mapped";
export type CompilationMessageType = "error" | "warning" | "info";

interface FeatureEntry {
  readonly name: string;
  readonly value: number;
}

const FEATURES: FeatureEntry[] = [
  { name: "core-features-and-limits", value: 0x01 },
  { name: "depth-clip-control", value: 0x02 },
  { name: "depth32float-stencil8", value: 0x03 },
  { name: "texture-compression-bc", value: 0x04 },
  { name: "texture-compression-bc-sliced-3d", value: 0x05 },
  { name: "texture-compression-etc2", value: 0x06 },
  { name: "texture-compression-astc", value: 0x07 },
  { name: "texture-compression-astc-sliced-3d", value: 0x08 },
  { name: "timestamp-query", value: 0x09 },
  { name: "indirect-first-instance", value: 0x0a },
  { name: "shader-f16", value: 0x0b },
  { name: "rg11b10ufloat-renderable", value: 0x0c },
  { name: "bgra8unorm-storage", value: 0x0d },
  { name: "float32-filterable", value: 0x0e },
  { name: "float32-blendable", value: 0x0f },
  { name: "clip-distances", value: 0x10 },
  { name: "dual-source-blending", value: 0x11 },
  { name: "subgroups", value: 0x12 },
  { name: "texture-formats-tier1", value: 0x13 },
  { name: "texture-formats-tier2", value: 0x14 },
  { name: "primitive-index", value: 0x15 },
  { name: "texture-component-swizzle", value: 0x16 },
  { name: "chromium-experimental-timestamp-query-inside-passes", value: 0x50003 },
  { name: "chromium-experimental-subgroup-matrix", value: 0x50034 },
];

function featureName(value: number): string | undefined {
  for (const entry of FEATURES) if (entry.value === value) return entry.name;
  return undefined;
}

function featureValue(name: string): number {
  for (const entry of FEATURES) if (entry.name === name) return entry.value;
  throw new TypeError(`Unknown or unsupported WebGPU feature '${name}'`);
}

function powerPreferenceValue(value: PowerPreference | undefined): number {
  if (value === "low-power") return 1;
  if (value === "high-performance") return 2;
  return 0;
}

function bufferBindingTypeValue(value: BufferBindingType | undefined): number {
  if (value === "storage") return 3;
  if (value === "read-only-storage") return 4;
  return 2; // "uniform" is the WebGPU default
}

function errorFilterValue(filter: ErrorFilter): number {
  if (filter === "out-of-memory") return 2;
  if (filter === "internal") return 3;
  return 1;
}

function errorTypeName(value: number): ErrorType {
  if (value === 2) return "validation";
  if (value === 3) return "out-of-memory";
  if (value === 4) return "internal";
  return "unknown";
}

function queryTypeValue(type: QueryType): number {
  return type === "timestamp" ? 2 : 1;
}

function compilationMessageType(value: number): CompilationMessageType {
  if (value === 1) return "error";
  if (value === 2) return "warning";
  return "info";
}

function lastError(fallback: string): string {
  let text = "";
  chgLastError((message) => {
    text = message;
  });
  return text.length > 0 ? text : fallback;
}

// ---------------------------------------------------------------------------
// Descriptors (record types; globals.ts aliases the GPU*Descriptor names)

export interface RequestAdapterOptions {
  powerPreference?: PowerPreference;
  forceFallbackAdapter?: boolean;
}

/** GPUSupportedLimits field names, all optional. */
export interface RequiredLimits {
  maxTextureDimension1D?: number;
  maxTextureDimension2D?: number;
  maxTextureDimension3D?: number;
  maxTextureArrayLayers?: number;
  maxBindGroups?: number;
  maxBindGroupsPlusVertexBuffers?: number;
  maxBindingsPerBindGroup?: number;
  maxDynamicUniformBuffersPerPipelineLayout?: number;
  maxDynamicStorageBuffersPerPipelineLayout?: number;
  maxSampledTexturesPerShaderStage?: number;
  maxSamplersPerShaderStage?: number;
  maxStorageBuffersPerShaderStage?: number;
  maxStorageTexturesPerShaderStage?: number;
  maxUniformBuffersPerShaderStage?: number;
  maxUniformBufferBindingSize?: number;
  maxStorageBufferBindingSize?: number;
  minUniformBufferOffsetAlignment?: number;
  minStorageBufferOffsetAlignment?: number;
  maxVertexBuffers?: number;
  maxBufferSize?: number;
  maxVertexAttributes?: number;
  maxVertexBufferArrayStride?: number;
  maxInterStageShaderVariables?: number;
  maxColorAttachments?: number;
  maxColorAttachmentBytesPerSample?: number;
  maxComputeWorkgroupStorageSize?: number;
  maxComputeInvocationsPerWorkgroup?: number;
  maxComputeWorkgroupSizeX?: number;
  maxComputeWorkgroupSizeY?: number;
  maxComputeWorkgroupSizeZ?: number;
  maxComputeWorkgroupsPerDimension?: number;
  maxImmediateSize?: number;
}

export interface DeviceDescriptor {
  label?: string;
  requiredFeatures?: string[];
  requiredLimits?: RequiredLimits;
}

export interface BufferDescriptor {
  label?: string;
  size: number;
  usage: number;
  mappedAtCreation?: boolean;
}

export interface ShaderModuleDescriptor {
  label?: string;
  code: string;
}

export interface BufferBindingLayout {
  type?: BufferBindingType;
  hasDynamicOffset?: boolean;
  minBindingSize?: number;
}

export interface TextureBindingLayout {
  sampleType?: TextureSampleType;
  viewDimension?: TextureViewDimension;
  multisampled?: boolean;
}

export interface StorageTextureBindingLayout {
  access?: StorageTextureAccess;
  format: string;
  viewDimension?: TextureViewDimension;
}

export interface SamplerBindingLayout {
  type?: SamplerBindingType;
}

/** Exactly one of buffer, texture, storageTexture and sampler. */
export interface BindGroupLayoutEntry {
  binding: number;
  visibility: number;
  buffer?: BufferBindingLayout;
  texture?: TextureBindingLayout;
  storageTexture?: StorageTextureBindingLayout;
  sampler?: SamplerBindingLayout;
}

export interface BindGroupLayoutDescriptor {
  label?: string;
  entries: BindGroupLayoutEntry[];
}

export interface PipelineLayoutDescriptor {
  label?: string;
  bindGroupLayouts: NativeGPUBindGroupLayout[];
}

export interface PipelineConstant {
  key: string;
  value: number;
}

export interface ProgrammableStage {
  module: NativeGPUShaderModule;
  entryPoint?: string;
  /**
   * Pipeline-overridable constants. A list rather than the JS API's record:
   * scriptc cannot enumerate the keys of a record.
   */
  constants?: PipelineConstant[];
}

export interface ComputePipelineDescriptor {
  label?: string;
  layout: NativeGPUPipelineLayout | "auto";
  compute: ProgrammableStage;
}

export interface BufferBinding {
  buffer: NativeGPUBuffer;
  offset?: number;
  size?: number;
}

export type BindingResource =
  | BufferBinding
  | NativeGPUBuffer
  | NativeGPUSampler
  | NativeGPUTextureView
  | NativeGPUTexture;

export interface BindGroupEntry {
  binding: number;
  resource: BindingResource;
}

export interface BindGroupDescriptor {
  label?: string;
  layout: NativeGPUBindGroupLayout;
  entries: BindGroupEntry[];
}

export interface ObjectDescriptor {
  label?: string;
}

export interface ComputePassTimestampWrites {
  querySet: NativeGPUQuerySet;
  beginningOfPassWriteIndex?: number;
  endOfPassWriteIndex?: number;
}

export interface ComputePassDescriptor {
  label?: string;
  timestampWrites?: ComputePassTimestampWrites;
}

export interface QuerySetDescriptor {
  label?: string;
  type: QueryType;
  count: number;
}

export interface Extent3DDict {
  width: number;
  height?: number;
  depthOrArrayLayers?: number;
}

export type Extent3D = number[] | Extent3DDict;

export interface Origin3DDict {
  x?: number;
  y?: number;
  z?: number;
}

export type Origin3D = number[] | Origin3DDict;

export interface Origin2DDict {
  x?: number;
  y?: number;
}

export type Origin2D = number[] | Origin2DDict;

export interface TextureDescriptor {
  label?: string;
  size: Extent3D;
  mipLevelCount?: number;
  sampleCount?: number;
  dimension?: TextureDimension;
  format: string;
  usage: number;
  viewFormats?: string[];
}

export interface TextureViewDescriptor {
  label?: string;
  format?: string;
  dimension?: TextureViewDimension;
  usage?: number;
  aspect?: TextureAspect;
  baseMipLevel?: number;
  mipLevelCount?: number;
  baseArrayLayer?: number;
  arrayLayerCount?: number;
}

export interface SamplerDescriptor {
  label?: string;
  addressModeU?: AddressMode;
  addressModeV?: AddressMode;
  addressModeW?: AddressMode;
  magFilter?: FilterMode;
  minFilter?: FilterMode;
  mipmapFilter?: MipmapFilterMode;
  lodMinClamp?: number;
  lodMaxClamp?: number;
  compare?: CompareFunction;
  maxAnisotropy?: number;
}

export interface TexelCopyBufferLayout {
  offset?: number;
  bytesPerRow?: number;
  rowsPerImage?: number;
}

export interface TexelCopyBufferInfo {
  buffer: NativeGPUBuffer;
  offset?: number;
  bytesPerRow?: number;
  rowsPerImage?: number;
}

export interface TexelCopyTextureInfo {
  texture: NativeGPUTexture;
  mipLevel?: number;
  origin?: Origin3D;
  aspect?: TextureAspect;
}

export interface CopyExternalImageSourceInfo {
  source: NativeImageBitmap;
  origin?: Origin2D;
  flipY?: boolean;
}

export interface CopyExternalImageDestInfo {
  texture: NativeGPUTexture;
  mipLevel?: number;
  origin?: Origin3D;
  aspect?: TextureAspect;
  colorSpace?: "srgb";
  premultipliedAlpha?: boolean;
}

// ---------------------------------------------------------------------------
// Extents, origins and staged texel copy endpoints

interface Size3 {
  width: number;
  height: number;
  depthOrArrayLayers: number;
}

function extentOf(size: Extent3D): Size3 {
  if (Array.isArray(size)) {
    if (size.length < 1 || size.length > 3) throw new TypeError(`Extent needs 1 to 3 values, got ${size.length}`);
    return { width: size[0] ?? 0, height: size[1] ?? 1, depthOrArrayLayers: size[2] ?? 1 };
  }
  return { width: size.width, height: size.height ?? 1, depthOrArrayLayers: size.depthOrArrayLayers ?? 1 };
}

interface Point3 {
  x: number;
  y: number;
  z: number;
}

function origin3DOf(origin: Origin3D | undefined): Point3 {
  if (origin === undefined) return { x: 0, y: 0, z: 0 };
  if (Array.isArray(origin)) {
    if (origin.length > 3) throw new TypeError(`Origin needs at most 3 values, got ${origin.length}`);
    return { x: origin[0] ?? 0, y: origin[1] ?? 0, z: origin[2] ?? 0 };
  }
  return { x: origin.x ?? 0, y: origin.y ?? 0, z: origin.z ?? 0 };
}

function origin2DOf(origin: Origin2D | undefined): Point3 {
  if (origin === undefined) return { x: 0, y: 0, z: 0 };
  if (Array.isArray(origin)) {
    if (origin.length > 2) throw new TypeError(`Origin needs at most 2 values, got ${origin.length}`);
    return { x: origin[0] ?? 0, y: origin[1] ?? 0, z: 0 };
  }
  return { x: origin.x ?? 0, y: origin.y ?? 0, z: 0 };
}

// Slots of chg_copy_texture / chg_copy_buffer.
const SOURCE = 0;
const DESTINATION = 1;

function stageTexture(
  slot: number,
  texture: NativeGPUTexture,
  mipLevel: number | undefined,
  origin: Origin3D | undefined,
  aspect: TextureAspect | undefined,
): void {
  const point = origin3DOf(origin);
  chgCopyTexture(slot, texture.handle, mipLevel ?? 0, point.x, point.y, point.z, textureAspectValue(aspect));
}

function stageBuffer(slot: number, info: TexelCopyBufferInfo): void {
  chgCopyBuffer(slot, info.buffer.handle, info.offset ?? 0, info.bytesPerRow ?? UNDEFINED_U32, info.rowsPerImage ?? UNDEFINED_U32);
}

function stageExtent(size: Extent3D): void {
  const extent = extentOf(size);
  chgCopyExtent(extent.width, extent.height, extent.depthOrArrayLayers);
}

// ---------------------------------------------------------------------------
// Errors

export class NativeGPUError {
  constructor(
    readonly type: ErrorType,
    readonly message: string,
  ) {}
}

export class NativeGPUUncapturedErrorEvent {
  readonly type = "uncapturederror";
  constructor(readonly error: NativeGPUError) {}
}

export type UncapturedErrorListener = (event: NativeGPUUncapturedErrorEvent) => void;

const devices = new Map<number, NativeGPUDevice>();

interface PendingError {
  device: number;
  type: number;
  message: string;
}

/**
 * Deliver uncaptured errors and device loss queued by the shim. Called after
 * every operation that can raise them; listeners run outside the FFI callback.
 */
function drainErrors(): void {
  const pending: PendingError[] = [];
  chgTakeErrors((device, type, message) => {
    pending.push({ device, type, message });
  });
  for (const entry of pending) {
    const device = devices.get(entry.device);
    if (entry.type === 0) {
      console.error(`[WebGPU] device lost: ${entry.message}`);
      if (device) device.markLost(entry.message);
      continue;
    }
    const error = new NativeGPUError(errorTypeName(entry.type), entry.message);
    if (device) {
      device.dispatchUncapturedError(error);
    } else {
      console.error(`[WebGPU] ${error.type} error: ${error.message}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Limits, features, adapter info

export class NativeGPUSupportedLimits {
  readonly maxTextureDimension1D: number;
  readonly maxTextureDimension2D: number;
  readonly maxTextureDimension3D: number;
  readonly maxTextureArrayLayers: number;
  readonly maxBindGroups: number;
  readonly maxBindGroupsPlusVertexBuffers: number;
  readonly maxBindingsPerBindGroup: number;
  readonly maxDynamicUniformBuffersPerPipelineLayout: number;
  readonly maxDynamicStorageBuffersPerPipelineLayout: number;
  readonly maxSampledTexturesPerShaderStage: number;
  readonly maxSamplersPerShaderStage: number;
  readonly maxStorageBuffersPerShaderStage: number;
  readonly maxStorageTexturesPerShaderStage: number;
  readonly maxUniformBuffersPerShaderStage: number;
  readonly maxUniformBufferBindingSize: number;
  readonly maxStorageBufferBindingSize: number;
  readonly minUniformBufferOffsetAlignment: number;
  readonly minStorageBufferOffsetAlignment: number;
  readonly maxVertexBuffers: number;
  readonly maxBufferSize: number;
  readonly maxVertexAttributes: number;
  readonly maxVertexBufferArrayStride: number;
  readonly maxInterStageShaderVariables: number;
  readonly maxColorAttachments: number;
  readonly maxColorAttachmentBytesPerSample: number;
  readonly maxComputeWorkgroupStorageSize: number;
  readonly maxComputeInvocationsPerWorkgroup: number;
  readonly maxComputeWorkgroupSizeX: number;
  readonly maxComputeWorkgroupSizeY: number;
  readonly maxComputeWorkgroupSizeZ: number;
  readonly maxComputeWorkgroupsPerDimension: number;
  readonly maxImmediateSize: number;

  /** `read(i)` returns field i in WGPULimits declaration order. */
  constructor(read: (field: number) => number) {
    this.maxTextureDimension1D = read(0);
    this.maxTextureDimension2D = read(1);
    this.maxTextureDimension3D = read(2);
    this.maxTextureArrayLayers = read(3);
    this.maxBindGroups = read(4);
    this.maxBindGroupsPlusVertexBuffers = read(5);
    this.maxBindingsPerBindGroup = read(6);
    this.maxDynamicUniformBuffersPerPipelineLayout = read(7);
    this.maxDynamicStorageBuffersPerPipelineLayout = read(8);
    this.maxSampledTexturesPerShaderStage = read(9);
    this.maxSamplersPerShaderStage = read(10);
    this.maxStorageBuffersPerShaderStage = read(11);
    this.maxStorageTexturesPerShaderStage = read(12);
    this.maxUniformBuffersPerShaderStage = read(13);
    this.maxUniformBufferBindingSize = read(14);
    this.maxStorageBufferBindingSize = read(15);
    this.minUniformBufferOffsetAlignment = read(16);
    this.minStorageBufferOffsetAlignment = read(17);
    this.maxVertexBuffers = read(18);
    this.maxBufferSize = read(19);
    this.maxVertexAttributes = read(20);
    this.maxVertexBufferArrayStride = read(21);
    this.maxInterStageShaderVariables = read(22);
    this.maxColorAttachments = read(23);
    this.maxColorAttachmentBytesPerSample = read(24);
    this.maxComputeWorkgroupStorageSize = read(25);
    this.maxComputeInvocationsPerWorkgroup = read(26);
    this.maxComputeWorkgroupSizeX = read(27);
    this.maxComputeWorkgroupSizeY = read(28);
    this.maxComputeWorkgroupSizeZ = read(29);
    this.maxComputeWorkgroupsPerDimension = read(30);
    this.maxImmediateSize = read(31);
  }
}

function requestLimits(limits: RequiredLimits): void {
  const set = (field: number, value: number | undefined): void => {
    if (value !== undefined) chgRequestLimit(field, value);
  };
  set(0, limits.maxTextureDimension1D);
  set(1, limits.maxTextureDimension2D);
  set(2, limits.maxTextureDimension3D);
  set(3, limits.maxTextureArrayLayers);
  set(4, limits.maxBindGroups);
  set(5, limits.maxBindGroupsPlusVertexBuffers);
  set(6, limits.maxBindingsPerBindGroup);
  set(7, limits.maxDynamicUniformBuffersPerPipelineLayout);
  set(8, limits.maxDynamicStorageBuffersPerPipelineLayout);
  set(9, limits.maxSampledTexturesPerShaderStage);
  set(10, limits.maxSamplersPerShaderStage);
  set(11, limits.maxStorageBuffersPerShaderStage);
  set(12, limits.maxStorageTexturesPerShaderStage);
  set(13, limits.maxUniformBuffersPerShaderStage);
  set(14, limits.maxUniformBufferBindingSize);
  set(15, limits.maxStorageBufferBindingSize);
  set(16, limits.minUniformBufferOffsetAlignment);
  set(17, limits.minStorageBufferOffsetAlignment);
  set(18, limits.maxVertexBuffers);
  set(19, limits.maxBufferSize);
  set(20, limits.maxVertexAttributes);
  set(21, limits.maxVertexBufferArrayStride);
  set(22, limits.maxInterStageShaderVariables);
  set(23, limits.maxColorAttachments);
  set(24, limits.maxColorAttachmentBytesPerSample);
  set(25, limits.maxComputeWorkgroupStorageSize);
  set(26, limits.maxComputeInvocationsPerWorkgroup);
  set(27, limits.maxComputeWorkgroupSizeX);
  set(28, limits.maxComputeWorkgroupSizeY);
  set(29, limits.maxComputeWorkgroupSizeZ);
  set(30, limits.maxComputeWorkgroupsPerDimension);
  set(31, limits.maxImmediateSize);
}

export class NativeGPUSupportedFeatures {
  private readonly names = new Set<string>();

  constructor(values: number[]) {
    for (const value of values) {
      const name = featureName(value);
      if (name !== undefined) this.names.add(name);
    }
  }

  has(name: string): boolean {
    return this.names.has(name);
  }

  get size(): number {
    return this.names.size;
  }
}

export class NativeGPUAdapterInfo {
  vendor = "";
  architecture = "";
  device = "";
  description = "";
  subgroupMinSize = 0;
  subgroupMaxSize = 0;
  /** webgpu.h WGPUBackendType (6 = Vulkan). Not part of the JS API. */
  backendType = 0;
}

// ---------------------------------------------------------------------------
// GPU and adapter

export class NativeGPU {
  async requestAdapter(options: RequestAdapterOptions = {}): Promise<NativeGPUAdapter | null> {
    const handle = chgRequestAdapter(
      powerPreferenceValue(options.powerPreference),
      0,
      options.forceFallbackAdapter === true,
    );
    return handle === 0 ? null : new NativeGPUAdapter(handle);
  }
}

/** The native counterpart of `navigator.gpu`. */
export const gpu = new NativeGPU();

export class NativeGPUAdapter {
  readonly features: NativeGPUSupportedFeatures;
  readonly limits: NativeGPUSupportedLimits;
  readonly info: NativeGPUAdapterInfo;

  constructor(readonly handle: number) {
    const values: number[] = [];
    chgAdapterFeatures(handle, (feature) => {
      values.push(feature);
    });
    this.features = new NativeGPUSupportedFeatures(values);
    this.limits = new NativeGPUSupportedLimits((field) => chgAdapterLimit(handle, field));
    const info = new NativeGPUAdapterInfo();
    chgAdapterInfo(handle, (field, value) => {
      if (field === 0) info.vendor = value;
      else if (field === 1) info.architecture = value;
      else if (field === 2) info.device = value;
      else if (field === 3) info.description = value;
    });
    info.backendType = chgAdapterInfoNumber(handle, 0);
    info.subgroupMinSize = chgAdapterInfoNumber(handle, 4);
    info.subgroupMaxSize = chgAdapterInfoNumber(handle, 5);
    this.info = info;
  }

  async requestDevice(descriptor: DeviceDescriptor = {}): Promise<NativeGPUDevice> {
    for (const name of descriptor.requiredFeatures ?? []) chgRequestFeature(featureValue(name));
    if (descriptor.requiredLimits !== undefined) requestLimits(descriptor.requiredLimits);
    const label = descriptor.label ?? "";
    const handle = chgAdapterRequestDevice(this.handle, label);
    if (handle === 0) throw new Error(lastError("requestDevice failed"));
    return new NativeGPUDevice(handle, label);
  }
}

// ---------------------------------------------------------------------------
// Device and queue

export class NativeGPUDevice {
  readonly queue: NativeGPUQueue;
  readonly features: NativeGPUSupportedFeatures;
  readonly limits: NativeGPUSupportedLimits;
  onuncapturederror: UncapturedErrorListener | null = null;
  private readonly listeners: UncapturedErrorListener[] = [];
  private lostMessage: string | undefined;

  constructor(
    readonly handle: number,
    public label: string,
  ) {
    this.queue = new NativeGPUQueue(chgDeviceGetQueue(handle));
    const values: number[] = [];
    chgDeviceFeatures(handle, (feature) => {
      values.push(feature);
    });
    this.features = new NativeGPUSupportedFeatures(values);
    this.limits = new NativeGPUSupportedLimits((field) => chgDeviceLimit(handle, field));
    devices.set(handle, this);
  }

  /** True once the device reported loss (message via console.error). */
  get isLost(): boolean {
    return this.lostMessage !== undefined;
  }

  markLost(message: string): void {
    this.lostMessage = message;
  }

  addEventListener(type: "uncapturederror", listener: UncapturedErrorListener): void {
    if (type === "uncapturederror") this.listeners.push(listener);
  }

  removeEventListener(type: "uncapturederror", listener: UncapturedErrorListener): void {
    if (type !== "uncapturederror") return;
    const index = this.listeners.indexOf(listener);
    if (index >= 0) this.listeners.splice(index, 1);
  }

  dispatchUncapturedError(error: NativeGPUError): void {
    const event = new NativeGPUUncapturedErrorEvent(error);
    const handler = this.onuncapturederror;
    if (handler === null && this.listeners.length === 0) {
      console.error(`[WebGPU] ${error.type} error: ${error.message}`);
      return;
    }
    if (handler !== null) handler(event);
    for (const listener of this.listeners) listener(event);
  }

  createBuffer(descriptor: BufferDescriptor): NativeGPUBuffer {
    const label = descriptor.label ?? "";
    const mapped = descriptor.mappedAtCreation === true;
    const handle = chgDeviceCreateBuffer(this.handle, descriptor.size, descriptor.usage, mapped, label);
    drainErrors();
    return new NativeGPUBuffer(handle, descriptor.size, descriptor.usage, label, mapped);
  }

  createShaderModule(descriptor: ShaderModuleDescriptor): NativeGPUShaderModule {
    const label = descriptor.label ?? "";
    const handle = chgDeviceCreateShaderModule(this.handle, descriptor.code, label);
    drainErrors();
    return new NativeGPUShaderModule(handle, label);
  }

  createTexture(descriptor: TextureDescriptor): NativeGPUTexture {
    const size = extentOf(descriptor.size);
    const format = textureFormatValue(descriptor.format);
    // Converted before staging: a throw must not leave formats in the shim's builder.
    const viewFormats: number[] = [];
    for (const name of descriptor.viewFormats ?? []) viewFormats.push(textureFormatValue(name));
    for (const value of viewFormats) chgTextureViewFormatPush(value);
    const dimension = descriptor.dimension ?? "2d";
    const mipLevelCount = descriptor.mipLevelCount ?? 1;
    const sampleCount = descriptor.sampleCount ?? 1;
    const label = descriptor.label ?? "";
    const handle = chgDeviceCreateTexture(
      this.handle,
      textureDimensionValue(dimension),
      size.width,
      size.height,
      size.depthOrArrayLayers,
      format,
      descriptor.usage,
      mipLevelCount,
      sampleCount,
      label,
    );
    drainErrors();
    return new NativeGPUTexture(
      handle,
      size.width,
      size.height,
      size.depthOrArrayLayers,
      mipLevelCount,
      sampleCount,
      dimension,
      descriptor.format,
      descriptor.usage,
      label,
    );
  }

  createSampler(descriptor: SamplerDescriptor = {}): NativeGPUSampler {
    const label = descriptor.label ?? "";
    const handle = chgDeviceCreateSampler(
      this.handle,
      addressModeValue(descriptor.addressModeU),
      addressModeValue(descriptor.addressModeV),
      addressModeValue(descriptor.addressModeW),
      filterModeValue(descriptor.magFilter),
      filterModeValue(descriptor.minFilter),
      filterModeValue(descriptor.mipmapFilter),
      descriptor.lodMinClamp ?? 0,
      descriptor.lodMaxClamp ?? 32,
      compareFunctionValue(descriptor.compare),
      descriptor.maxAnisotropy ?? 1,
      label,
    );
    drainErrors();
    return new NativeGPUSampler(handle, label);
  }

  createBindGroupLayout(descriptor: BindGroupLayoutDescriptor): NativeGPUBindGroupLayout {
    // Validated before staging: a throw must not leave entries in the shim's builder.
    for (const entry of descriptor.entries) {
      let kinds = 0;
      if (entry.buffer !== undefined) kinds++;
      if (entry.texture !== undefined) kinds++;
      if (entry.sampler !== undefined) kinds++;
      const storage = entry.storageTexture;
      if (storage !== undefined) {
        kinds++;
        textureFormatValue(storage.format);
      }
      if (kinds !== 1) {
        throw new TypeError(
          `Bind group layout entry ${entry.binding}: set exactly one of buffer, texture, storageTexture and sampler`,
        );
      }
    }
    for (const entry of descriptor.entries) {
      const buffer = entry.buffer;
      const texture = entry.texture;
      const storage = entry.storageTexture;
      const sampler = entry.sampler;
      if (buffer !== undefined) {
        chgBglBuffer(
          entry.binding,
          entry.visibility,
          bufferBindingTypeValue(buffer.type),
          buffer.hasDynamicOffset === true,
          buffer.minBindingSize ?? 0,
        );
      } else if (texture !== undefined) {
        chgBglTexture(
          entry.binding,
          entry.visibility,
          textureSampleTypeValue(texture.sampleType),
          textureViewDimensionValue(texture.viewDimension ?? "2d"),
          texture.multisampled === true,
        );
      } else if (storage !== undefined) {
        chgBglStorageTexture(
          entry.binding,
          entry.visibility,
          storageTextureAccessValue(storage.access),
          textureFormatValue(storage.format),
          textureViewDimensionValue(storage.viewDimension ?? "2d"),
        );
      } else if (sampler !== undefined) {
        chgBglSampler(entry.binding, entry.visibility, samplerBindingTypeValue(sampler.type));
      }
    }
    const label = descriptor.label ?? "";
    const handle = chgDeviceCreateBindGroupLayout(this.handle, label);
    drainErrors();
    return new NativeGPUBindGroupLayout(handle, label);
  }

  createPipelineLayout(descriptor: PipelineLayoutDescriptor): NativeGPUPipelineLayout {
    for (const layout of descriptor.bindGroupLayouts) chgPipelineLayoutPush(layout.handle);
    const label = descriptor.label ?? "";
    const handle = chgDeviceCreatePipelineLayout(this.handle, label);
    drainErrors();
    return new NativeGPUPipelineLayout(handle, label);
  }

  private stagePipeline(descriptor: ComputePipelineDescriptor): number {
    for (const constant of descriptor.compute.constants ?? []) chgConstantPush(constant.key, constant.value);
    const layout = descriptor.layout;
    return layout === "auto" ? 0 : layout.handle;
  }

  createComputePipeline(descriptor: ComputePipelineDescriptor): NativeGPUComputePipeline {
    const layout = this.stagePipeline(descriptor);
    const label = descriptor.label ?? "";
    const handle = chgDeviceCreateComputePipeline(
      this.handle,
      layout,
      descriptor.compute.module.handle,
      descriptor.compute.entryPoint ?? "",
      label,
      false,
    );
    drainErrors();
    return new NativeGPUComputePipeline(handle, label);
  }

  /** Rejects with the validation/internal message instead of raising an uncaptured error. */
  async createComputePipelineAsync(descriptor: ComputePipelineDescriptor): Promise<NativeGPUComputePipeline> {
    const layout = this.stagePipeline(descriptor);
    const label = descriptor.label ?? "";
    const handle = chgDeviceCreateComputePipeline(
      this.handle,
      layout,
      descriptor.compute.module.handle,
      descriptor.compute.entryPoint ?? "",
      label,
      true,
    );
    drainErrors();
    if (handle === 0) throw new Error(`createComputePipelineAsync '${label}': ${lastError("failed")}`);
    return new NativeGPUComputePipeline(handle, label);
  }

  createBindGroup(descriptor: BindGroupDescriptor): NativeGPUBindGroup {
    for (const entry of descriptor.entries) {
      const resource = entry.resource;
      if (resource instanceof NativeGPUSampler) {
        chgBindGroupSampler(entry.binding, resource.handle);
      } else if (resource instanceof NativeGPUTextureView) {
        chgBindGroupTextureView(entry.binding, resource.handle);
      } else if (resource instanceof NativeGPUTexture) {
        chgBindGroupTextureView(entry.binding, resource.createView().handle);
      } else if (resource instanceof NativeGPUBuffer) {
        chgBindGroupBuffer(entry.binding, resource.handle, 0, -1);
      } else {
        chgBindGroupBuffer(entry.binding, resource.buffer.handle, resource.offset ?? 0, resource.size ?? -1);
      }
    }
    const label = descriptor.label ?? "";
    const handle = chgDeviceCreateBindGroup(this.handle, descriptor.layout.handle, label);
    drainErrors();
    return new NativeGPUBindGroup(handle, label);
  }

  createCommandEncoder(descriptor: ObjectDescriptor = {}): NativeGPUCommandEncoder {
    const label = descriptor.label ?? "";
    return new NativeGPUCommandEncoder(chgDeviceCreateCommandEncoder(this.handle, label), label);
  }

  createQuerySet(descriptor: QuerySetDescriptor): NativeGPUQuerySet {
    const label = descriptor.label ?? "";
    const handle = chgDeviceCreateQuerySet(this.handle, queryTypeValue(descriptor.type), descriptor.count, label);
    drainErrors();
    return new NativeGPUQuerySet(handle, descriptor.type, descriptor.count, label);
  }

  pushErrorScope(filter: ErrorFilter): void {
    chgDevicePushErrorScope(this.handle, errorFilterValue(filter));
  }

  async popErrorScope(): Promise<NativeGPUError | null> {
    let message = "";
    const type = chgDevicePopErrorScope(this.handle, (_type, text) => {
      message = text;
    });
    drainErrors();
    if (type === -1) throw new Error(`popErrorScope: ${message}`);
    return type === 1 ? null : new NativeGPUError(errorTypeName(type), message);
  }

  destroy(): void {
    chgDeviceDestroy(this.handle);
    drainErrors();
  }
}

export class NativeGPUQueue {
  label = "";

  constructor(readonly handle: number) {}

  submit(commandBuffers: NativeGPUCommandBuffer[]): void {
    for (const commandBuffer of commandBuffers) chgSubmitPush(commandBuffer.take());
    chgQueueSubmit(this.handle);
    drainErrors();
  }

  writeBuffer(buffer: NativeGPUBuffer, bufferOffset: number, data: Uint8Array, dataOffset?: number, size?: number): void {
    const start = dataOffset ?? 0;
    const end = size === undefined ? data.byteLength : start + size;
    chgQueueWriteBuffer(
      this.handle,
      buffer.handle,
      bufferOffset,
      start === 0 && end === data.byteLength ? data : data.subarray(start, end),
    );
  }

  writeTexture(destination: TexelCopyTextureInfo, data: Uint8Array, dataLayout: TexelCopyBufferLayout, size: Extent3D): void {
    stageTexture(DESTINATION, destination.texture, destination.mipLevel, destination.origin, destination.aspect);
    stageExtent(size);
    chgQueueWriteTexture(
      this.handle,
      data,
      dataLayout.offset ?? 0,
      dataLayout.bytesPerRow ?? UNDEFINED_U32,
      dataLayout.rowsPerImage ?? UNDEFINED_U32,
    );
    drainErrors();
  }

  /**
   * Writes the decoded RGBA8 bytes of `source.source` unchanged, so the
   * destination must be rgba8unorm or rgba8unorm-srgb (sRGB-encoded data,
   * as browsers store it there). Throws when the source region leaves the image.
   */
  copyExternalImageToTexture(
    source: CopyExternalImageSourceInfo,
    destination: CopyExternalImageDestInfo,
    copySize: Extent3D,
  ): void {
    const format = destination.texture.format;
    if (format !== "rgba8unorm" && format !== "rgba8unorm-srgb") {
      throw new TypeError(
        `copyExternalImageToTexture: destination format '${format}' is not supported; use rgba8unorm or rgba8unorm-srgb`,
      );
    }
    const extent = extentOf(copySize);
    if (extent.depthOrArrayLayers !== 1) {
      throw new TypeError("copyExternalImageToTexture: copySize.depthOrArrayLayers must be 1");
    }
    const image = source.source.handle;
    const origin = origin2DOf(source.origin);
    stageTexture(DESTINATION, destination.texture, destination.mipLevel, destination.origin, destination.aspect);
    chgCopyExtent(extent.width, extent.height, 1);
    const ok = chgQueueWriteImage(
      this.handle,
      image,
      origin.x,
      origin.y,
      source.flipY === true,
      destination.premultipliedAlpha === true,
    );
    drainErrors();
    if (ok !== 1) throw new Error(lastError("copyExternalImageToTexture failed"));
  }

  async onSubmittedWorkDone(): Promise<void> {
    const status = chgQueueWorkDone(this.handle);
    drainErrors();
    if (status !== 1) throw new Error(`onSubmittedWorkDone failed (status ${status})`);
  }
}

// ---------------------------------------------------------------------------
// Buffers

interface MappedWrite {
  offset: number;
  bytes: Uint8Array;
}

export class NativeGPUBuffer {
  private state: BufferMapState;
  private writable: boolean;
  private mappedOffset = 0;
  private mappedSize: number;
  private writes: MappedWrite[] = [];
  private destroyed = false;

  constructor(
    readonly handle: number,
    readonly size: number,
    readonly usage: number,
    public label: string,
    mappedAtCreation: boolean,
  ) {
    this.state = mappedAtCreation ? "mapped" : "unmapped";
    this.writable = mappedAtCreation;
    this.mappedSize = mappedAtCreation ? size : 0;
  }

  get mapState(): BufferMapState {
    return this.state;
  }

  async mapAsync(mode: number, offset?: number, size?: number): Promise<void> {
    const start = offset ?? 0;
    const length = size ?? this.size - start;
    this.state = "pending";
    const status = chgBufferMap(this.handle, mode, start, length);
    drainErrors();
    if (status !== 1) {
      this.state = "unmapped";
      throw new Error(`mapAsync '${this.label}': ${lastError(`status ${status}`)}`);
    }
    this.state = "mapped";
    this.writable = (mode & MapMode.WRITE) !== 0;
    this.mappedOffset = start;
    this.mappedSize = length;
  }

  /**
   * A copy of the mapped range. For a writable mapping the returned array is
   * written back to the buffer on unmap(), which is what makes
   * `new Uint8Array(buffer.getMappedRange())` behave like the JS API there.
   */
  getMappedRange(offset?: number, size?: number): Uint8Array {
    if (this.state !== "mapped") throw new Error(`getMappedRange '${this.label}': buffer is not mapped`);
    const start = offset ?? this.mappedOffset;
    const length = size ?? this.mappedOffset + this.mappedSize - start;
    let bytes: Uint8Array = new Uint8Array(0);
    const ok = chgBufferReadMapped(this.handle, start, length, (data) => {
      bytes = data;
    });
    if (ok !== 1) throw new Error(`getMappedRange '${this.label}': [${start}, ${start + length}) is not mapped`);
    if (this.writable) this.writes.push({ offset: start, bytes });
    return bytes;
  }

  unmap(): void {
    if (this.state !== "mapped") return;
    for (const write of this.writes) chgBufferWriteMapped(this.handle, write.offset, write.bytes);
    this.writes = [];
    chgBufferUnmap(this.handle);
    this.state = "unmapped";
    this.writable = false;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.writes = [];
    this.state = "unmapped";
    chgBufferDestroy(this.handle);
    chgRelease(RELEASE_BUFFER, this.handle);
  }
}

// ---------------------------------------------------------------------------
// Textures, texture views, samplers

export class NativeGPUTexture {
  private destroyed = false;
  private readonly views = new Map<string, NativeGPUTextureView>();

  constructor(
    readonly handle: number,
    readonly width: number,
    readonly height: number,
    readonly depthOrArrayLayers: number,
    readonly mipLevelCount: number,
    readonly sampleCount: number,
    readonly dimension: TextureDimension,
    readonly format: string,
    readonly usage: number,
    public label: string,
  ) {}

  /**
   * Equal descriptors return the same view, so per-frame calls do not
   * accumulate native objects. Views live as long as the process: bind groups
   * and callers may still hold them after the texture is destroyed.
   */
  createView(descriptor: TextureViewDescriptor = {}): NativeGPUTextureView {
    const label = descriptor.label ?? "";
    const format = descriptor.format === undefined ? 0 : textureFormatValue(descriptor.format);
    const dimension = textureViewDimensionValue(descriptor.dimension);
    const baseMipLevel = descriptor.baseMipLevel ?? 0;
    const mipLevelCount = descriptor.mipLevelCount ?? UNDEFINED_U32;
    const baseArrayLayer = descriptor.baseArrayLayer ?? 0;
    const arrayLayerCount = descriptor.arrayLayerCount ?? UNDEFINED_U32;
    const aspect = textureAspectValue(descriptor.aspect);
    const usage = descriptor.usage ?? 0;
    const key = `${format} ${dimension} ${baseMipLevel} ${mipLevelCount} ${baseArrayLayer} ${arrayLayerCount} ${aspect} ${usage} ${label}`;
    const cached = this.views.get(key);
    if (cached !== undefined) return cached;
    const handle = chgTextureCreateView(
      this.handle,
      format,
      dimension,
      baseMipLevel,
      mipLevelCount,
      baseArrayLayer,
      arrayLayerCount,
      aspect,
      usage,
      label,
    );
    drainErrors();
    const view = new NativeGPUTextureView(handle, label);
    this.views.set(key, view);
    return view;
  }

  /**
   * Frees the GPU memory. The native object itself stays referenced, so a
   * later copy or bind group that names the texture gets a validation error,
   * as in browsers, instead of touching freed memory.
   */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    chgTextureDestroy(this.handle);
  }
}

export class NativeGPUTextureView {
  constructor(
    readonly handle: number,
    public label: string,
  ) {}
}

export class NativeGPUSampler {
  constructor(
    readonly handle: number,
    public label: string,
  ) {}
}

// ---------------------------------------------------------------------------
// Decoded images

/** A decoded image held natively: RGBA8, rows top to bottom, straight alpha. */
export class NativeImageBitmap {
  private current: number;

  constructor(
    handle: number,
    readonly width: number,
    readonly height: number,
  ) {
    this.current = handle;
  }

  /** The native image for the shim; throws after close(). */
  get handle(): number {
    if (this.current === 0) throw new Error("The image bitmap is closed");
    return this.current;
  }

  /** A copy of the decoded pixels. Not part of the JS API. */
  pixels(): Uint8Array {
    let bytes: Uint8Array = new Uint8Array(0);
    chgImageRead(this.handle, (data) => {
      bytes = data;
    });
    return bytes;
  }

  /** Frees the pixels, like ImageBitmap.close(). */
  close(): void {
    if (this.current === 0) return;
    chgImageFree(this.current);
    this.current = 0;
  }
}

/**
 * Decodes PNG, JPEG or WebP bytes: the native counterpart of
 * `createImageBitmap(new Blob([bytes]))`. Upload the result with
 * queue.copyExternalImageToTexture() and close() it afterwards.
 */
export function decodeImage(bytes: Uint8Array): NativeImageBitmap {
  const handle = chgImageDecode(bytes);
  if (handle === 0) throw new Error(`decodeImage: ${lastError("unsupported image")}`);
  return new NativeImageBitmap(handle, chgImageWidth(handle), chgImageHeight(handle));
}

// ---------------------------------------------------------------------------
// Shaders, layouts, pipelines, bind groups, query sets
//
// These stay referenced for the program's lifetime (Sandblaster caches them),
// so their Dawn references are intentionally never released.

export class NativeGPUCompilationMessage {
  constructor(
    readonly message: string,
    readonly type: CompilationMessageType,
    readonly lineNum: number,
    readonly linePos: number,
    readonly offset: number,
    readonly length: number,
  ) {}
}

export class NativeGPUCompilationInfo {
  constructor(readonly messages: NativeGPUCompilationMessage[]) {}
}

export class NativeGPUShaderModule {
  constructor(
    readonly handle: number,
    public label: string,
  ) {}

  async getCompilationInfo(): Promise<NativeGPUCompilationInfo> {
    const messages: NativeGPUCompilationMessage[] = [];
    chgShaderCompilationInfo(this.handle, (type, line, column, offset, length, message) => {
      messages.push(new NativeGPUCompilationMessage(message, compilationMessageType(type), line, column, offset, length));
    });
    return new NativeGPUCompilationInfo(messages);
  }
}

export class NativeGPUBindGroupLayout {
  constructor(
    readonly handle: number,
    public label: string,
  ) {}
}

export class NativeGPUPipelineLayout {
  constructor(
    readonly handle: number,
    public label: string,
  ) {}
}

export class NativeGPUComputePipeline {
  constructor(
    readonly handle: number,
    public label: string,
  ) {}

  getBindGroupLayout(index: number): NativeGPUBindGroupLayout {
    return new NativeGPUBindGroupLayout(chgComputePipelineGetBindGroupLayout(this.handle, index), "");
  }
}

export class NativeGPUBindGroup {
  constructor(
    readonly handle: number,
    public label: string,
  ) {}
}

export class NativeGPUQuerySet {
  private destroyed = false;

  constructor(
    readonly handle: number,
    readonly type: QueryType,
    readonly count: number,
    public label: string,
  ) {}

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    chgQuerySetDestroy(this.handle);
    chgRelease(RELEASE_QUERY_SET, this.handle);
  }
}

// ---------------------------------------------------------------------------
// Command encoding

const QUERY_INDEX_UNDEFINED = 0xffffffff;

export class NativeGPUCommandBuffer {
  private handle: number;

  constructor(
    handle: number,
    public label: string,
  ) {
    this.handle = handle;
  }

  /** Hands the command buffer to a submit; the shim releases it afterwards. */
  take(): number {
    const handle = this.handle;
    if (handle === 0) throw new Error(`Command buffer '${this.label}' was already submitted`);
    this.handle = 0;
    return handle;
  }
}

export class NativeGPUCommandEncoder {
  private finished = false;

  constructor(
    readonly handle: number,
    public label: string,
  ) {}

  beginComputePass(descriptor: ComputePassDescriptor = {}): NativeGPUComputePassEncoder {
    const label = descriptor.label ?? "";
    const writes = descriptor.timestampWrites;
    const handle = writes === undefined
      ? chgEncoderBeginComputePass(this.handle, label, 0, QUERY_INDEX_UNDEFINED, QUERY_INDEX_UNDEFINED)
      : chgEncoderBeginComputePass(
        this.handle,
        label,
        writes.querySet.handle,
        writes.beginningOfPassWriteIndex ?? QUERY_INDEX_UNDEFINED,
        writes.endOfPassWriteIndex ?? QUERY_INDEX_UNDEFINED,
      );
    return new NativeGPUComputePassEncoder(handle, label);
  }

  copyBufferToBuffer(
    source: NativeGPUBuffer,
    sourceOffset: number,
    destination: NativeGPUBuffer,
    destinationOffset: number,
    size: number,
  ): void {
    chgEncoderCopyBufferToBuffer(this.handle, source.handle, sourceOffset, destination.handle, destinationOffset, size);
  }

  copyBufferToTexture(source: TexelCopyBufferInfo, destination: TexelCopyTextureInfo, copySize: Extent3D): void {
    stageBuffer(SOURCE, source);
    stageTexture(DESTINATION, destination.texture, destination.mipLevel, destination.origin, destination.aspect);
    stageExtent(copySize);
    chgEncoderCopyBufferToTexture(this.handle);
  }

  copyTextureToBuffer(source: TexelCopyTextureInfo, destination: TexelCopyBufferInfo, copySize: Extent3D): void {
    stageTexture(SOURCE, source.texture, source.mipLevel, source.origin, source.aspect);
    stageBuffer(DESTINATION, destination);
    stageExtent(copySize);
    chgEncoderCopyTextureToBuffer(this.handle);
  }

  copyTextureToTexture(source: TexelCopyTextureInfo, destination: TexelCopyTextureInfo, copySize: Extent3D): void {
    stageTexture(SOURCE, source.texture, source.mipLevel, source.origin, source.aspect);
    stageTexture(DESTINATION, destination.texture, destination.mipLevel, destination.origin, destination.aspect);
    stageExtent(copySize);
    chgEncoderCopyTextureToTexture(this.handle);
  }

  clearBuffer(buffer: NativeGPUBuffer, offset?: number, size?: number): void {
    chgEncoderClearBuffer(this.handle, buffer.handle, offset ?? 0, size ?? -1);
  }

  resolveQuerySet(
    querySet: NativeGPUQuerySet,
    firstQuery: number,
    queryCount: number,
    destination: NativeGPUBuffer,
    destinationOffset: number,
  ): void {
    chgEncoderResolveQuerySet(this.handle, querySet.handle, firstQuery, queryCount, destination.handle, destinationOffset);
  }

  finish(descriptor: ObjectDescriptor = {}): NativeGPUCommandBuffer {
    if (this.finished) throw new Error(`Command encoder '${this.label}' is already finished`);
    this.finished = true;
    const label = descriptor.label ?? "";
    const handle = chgEncoderFinish(this.handle, label);
    drainErrors();
    return new NativeGPUCommandBuffer(handle, label);
  }
}

export class NativeGPUComputePassEncoder {
  private ended = false;

  constructor(
    readonly handle: number,
    public label: string,
  ) {}

  setPipeline(pipeline: NativeGPUComputePipeline): void {
    chgPassSetPipeline(this.handle, pipeline.handle);
  }

  setBindGroup(index: number, group: NativeGPUBindGroup | null, dynamicOffsets?: number[]): void {
    for (const offset of dynamicOffsets ?? []) chgDynamicOffsetPush(offset);
    chgPassSetBindGroup(this.handle, index, group === null ? 0 : group.handle);
  }

  dispatchWorkgroups(x: number, y?: number, z?: number): void {
    chgPassDispatch(this.handle, x, y ?? 1, z ?? 1);
  }

  dispatchWorkgroupsIndirect(indirectBuffer: NativeGPUBuffer, indirectOffset: number): void {
    chgPassDispatchIndirect(this.handle, indirectBuffer.handle, indirectOffset);
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    chgPassEnd(this.handle);
  }
}

