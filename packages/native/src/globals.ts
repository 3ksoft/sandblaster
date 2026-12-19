// Native-world WebGPU type names.
//
// Import this module by relative path from a scriptc entry. Code using global
// WebGPU types (GPUDevice, GPUBuffer, GPUBufferDescriptor, ...) typechecks
// against the concrete classes in gpu.ts and compiles statically.
//
// It must never share a TypeScript program with @webgpu/types: both declare
// the same global names. Browser and bun builds keep using @webgpu/types.
import type * as E from "./enums.ts";
import type * as N from "./gpu.ts";

declare global {
  type GPU = N.NativeGPU;
  type GPUAdapter = N.NativeGPUAdapter;
  type GPUAdapterInfo = N.NativeGPUAdapterInfo;
  type GPUSupportedFeatures = N.NativeGPUSupportedFeatures;
  type GPUSupportedLimits = N.NativeGPUSupportedLimits;
  type GPUDevice = N.NativeGPUDevice;
  type GPUQueue = N.NativeGPUQueue;
  type GPUBuffer = N.NativeGPUBuffer;
  type GPUTexture = N.NativeGPUTexture;
  type GPUTextureView = N.NativeGPUTextureView;
  type GPUSampler = N.NativeGPUSampler;
  type ImageBitmap = N.NativeImageBitmap;
  type GPUShaderModule = N.NativeGPUShaderModule;
  type GPUCompilationInfo = N.NativeGPUCompilationInfo;
  type GPUCompilationMessage = N.NativeGPUCompilationMessage;
  type GPUBindGroupLayout = N.NativeGPUBindGroupLayout;
  type GPUPipelineLayout = N.NativeGPUPipelineLayout;
  type GPUComputePipeline = N.NativeGPUComputePipeline;
  type GPUBindGroup = N.NativeGPUBindGroup;
  type GPUQuerySet = N.NativeGPUQuerySet;
  type GPUCommandEncoder = N.NativeGPUCommandEncoder;
  type GPUCommandBuffer = N.NativeGPUCommandBuffer;
  type GPUComputePassEncoder = N.NativeGPUComputePassEncoder;
  type GPUError = N.NativeGPUError;
  type GPUUncapturedErrorEvent = N.NativeGPUUncapturedErrorEvent;

  type GPURequestAdapterOptions = N.RequestAdapterOptions;
  type GPUDeviceDescriptor = N.DeviceDescriptor;
  type GPUBufferDescriptor = N.BufferDescriptor;
  type GPUShaderModuleDescriptor = N.ShaderModuleDescriptor;
  type GPUBufferBindingLayout = N.BufferBindingLayout;
  type GPUTextureBindingLayout = N.TextureBindingLayout;
  type GPUStorageTextureBindingLayout = N.StorageTextureBindingLayout;
  type GPUSamplerBindingLayout = N.SamplerBindingLayout;
  type GPUBindGroupLayoutEntry = N.BindGroupLayoutEntry;
  type GPUBindGroupLayoutDescriptor = N.BindGroupLayoutDescriptor;
  type GPUPipelineLayoutDescriptor = N.PipelineLayoutDescriptor;
  type GPUProgrammableStage = N.ProgrammableStage;
  type GPUComputePipelineDescriptor = N.ComputePipelineDescriptor;
  type GPUBufferBinding = N.BufferBinding;
  type GPUBindingResource = N.BindingResource;
  type GPUBindGroupEntry = N.BindGroupEntry;
  type GPUBindGroupDescriptor = N.BindGroupDescriptor;
  type GPUCommandEncoderDescriptor = N.ObjectDescriptor;
  type GPUCommandBufferDescriptor = N.ObjectDescriptor;
  type GPUComputePassTimestampWrites = N.ComputePassTimestampWrites;
  type GPUComputePassDescriptor = N.ComputePassDescriptor;
  type GPUQuerySetDescriptor = N.QuerySetDescriptor;
  type GPUTextureDescriptor = N.TextureDescriptor;
  type GPUTextureViewDescriptor = N.TextureViewDescriptor;
  type GPUSamplerDescriptor = N.SamplerDescriptor;
  type GPUExtent3D = N.Extent3D;
  type GPUExtent3DDict = N.Extent3DDict;
  type GPUOrigin3D = N.Origin3D;
  type GPUOrigin3DDict = N.Origin3DDict;
  type GPUOrigin2D = N.Origin2D;
  type GPUOrigin2DDict = N.Origin2DDict;
  type GPUTexelCopyBufferLayout = N.TexelCopyBufferLayout;
  type GPUTexelCopyBufferInfo = N.TexelCopyBufferInfo;
  type GPUTexelCopyTextureInfo = N.TexelCopyTextureInfo;
  type GPUCopyExternalImageSourceInfo = N.CopyExternalImageSourceInfo;
  type GPUCopyExternalImageDestInfo = N.CopyExternalImageDestInfo;

  type GPUPowerPreference = N.PowerPreference;
  type GPUBufferBindingType = N.BufferBindingType;
  type GPUErrorFilter = N.ErrorFilter;
  type GPUQueryType = N.QueryType;
  type GPUBufferMapState = N.BufferMapState;
  type GPUCompilationMessageType = N.CompilationMessageType;
  type GPUFeatureName = string;
  type GPUTextureFormat = string;
  type GPUTextureDimension = E.TextureDimension;
  type GPUTextureViewDimension = E.TextureViewDimension;
  type GPUTextureAspect = E.TextureAspect;
  type GPUTextureSampleType = E.TextureSampleType;
  type GPUStorageTextureAccess = E.StorageTextureAccess;
  type GPUSamplerBindingType = E.SamplerBindingType;
  type GPUAddressMode = E.AddressMode;
  type GPUFilterMode = E.FilterMode;
  type GPUMipmapFilterMode = E.MipmapFilterMode;
  type GPUCompareFunction = E.CompareFunction;

  type GPUBufferUsageFlags = number;
  type GPUTextureUsageFlags = number;
  type GPUMapModeFlags = number;
  type GPUShaderStageFlags = number;
  type GPUBufferDynamicOffset = number;
  type GPUSize32 = number;
  type GPUSize64 = number;
  type GPUIndex32 = number;
  type GPUIntegerCoordinate = number;
}

export {};
