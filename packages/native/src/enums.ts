// Texture and sampler string enums <-> webgpu.h values.
//
// Kept out of gpu.ts, which imports the FFI declarations, so test/enums.test.ts
// can check these tables against the vendored webgpu.h under bun.

export type TextureDimension = "1d" | "2d" | "3d";
export type TextureViewDimension = "1d" | "2d" | "2d-array" | "cube" | "cube-array" | "3d";
export type TextureAspect = "all" | "stencil-only" | "depth-only";
export type TextureSampleType = "float" | "unfilterable-float" | "depth" | "sint" | "uint";
export type StorageTextureAccess = "write-only" | "read-only" | "read-write";
export type SamplerBindingType = "filtering" | "non-filtering" | "comparison";
export type AddressMode = "clamp-to-edge" | "repeat" | "mirror-repeat";
export type FilterMode = "nearest" | "linear";
export type MipmapFilterMode = "nearest" | "linear";
export type CompareFunction =
  | "never"
  | "less"
  | "equal"
  | "less-equal"
  | "greater"
  | "not-equal"
  | "greater-equal"
  | "always";

/** WGPUTextureFormat in declaration order: the format at index i has value i + 1. */
export const TEXTURE_FORMATS: string[] = [
  "r8unorm", "r8snorm", "r8uint", "r8sint",
  "r16unorm", "r16snorm", "r16uint", "r16sint", "r16float",
  "rg8unorm", "rg8snorm", "rg8uint", "rg8sint",
  "r32float", "r32uint", "r32sint",
  "rg16unorm", "rg16snorm", "rg16uint", "rg16sint", "rg16float",
  "rgba8unorm", "rgba8unorm-srgb", "rgba8snorm", "rgba8uint", "rgba8sint",
  "bgra8unorm", "bgra8unorm-srgb",
  "rgb10a2uint", "rgb10a2unorm", "rg11b10ufloat", "rgb9e5ufloat",
  "rg32float", "rg32uint", "rg32sint",
  "rgba16unorm", "rgba16snorm", "rgba16uint", "rgba16sint", "rgba16float",
  "rgba32float", "rgba32uint", "rgba32sint",
  "stencil8", "depth16unorm", "depth24plus", "depth24plus-stencil8", "depth32float", "depth32float-stencil8",
  "bc1-rgba-unorm", "bc1-rgba-unorm-srgb", "bc2-rgba-unorm", "bc2-rgba-unorm-srgb",
  "bc3-rgba-unorm", "bc3-rgba-unorm-srgb", "bc4-r-unorm", "bc4-r-snorm", "bc5-rg-unorm", "bc5-rg-snorm",
  "bc6h-rgb-ufloat", "bc6h-rgb-float", "bc7-rgba-unorm", "bc7-rgba-unorm-srgb",
  "etc2-rgb8unorm", "etc2-rgb8unorm-srgb", "etc2-rgb8a1unorm", "etc2-rgb8a1unorm-srgb",
  "etc2-rgba8unorm", "etc2-rgba8unorm-srgb", "eac-r11unorm", "eac-r11snorm", "eac-rg11unorm", "eac-rg11snorm",
  "astc-4x4-unorm", "astc-4x4-unorm-srgb", "astc-5x4-unorm", "astc-5x4-unorm-srgb",
  "astc-5x5-unorm", "astc-5x5-unorm-srgb", "astc-6x5-unorm", "astc-6x5-unorm-srgb",
  "astc-6x6-unorm", "astc-6x6-unorm-srgb", "astc-8x5-unorm", "astc-8x5-unorm-srgb",
  "astc-8x6-unorm", "astc-8x6-unorm-srgb", "astc-8x8-unorm", "astc-8x8-unorm-srgb",
  "astc-10x5-unorm", "astc-10x5-unorm-srgb", "astc-10x6-unorm", "astc-10x6-unorm-srgb",
  "astc-10x8-unorm", "astc-10x8-unorm-srgb", "astc-10x10-unorm", "astc-10x10-unorm-srgb",
  "astc-12x10-unorm", "astc-12x10-unorm-srgb", "astc-12x12-unorm", "astc-12x12-unorm-srgb",
];

export function textureFormatValue(name: string): number {
  const index = TEXTURE_FORMATS.indexOf(name);
  if (index < 0) throw new TypeError(`Unknown or unsupported texture format '${name}'`);
  return index + 1;
}

export const TEXTURE_DIMENSIONS: TextureDimension[] = ["1d", "2d", "3d"];
export const TEXTURE_VIEW_DIMENSIONS: TextureViewDimension[] = ["1d", "2d", "2d-array", "cube", "cube-array", "3d"];
export const TEXTURE_ASPECTS: TextureAspect[] = ["all", "stencil-only", "depth-only"];
export const TEXTURE_SAMPLE_TYPES: TextureSampleType[] = ["float", "unfilterable-float", "depth", "sint", "uint"];
export const STORAGE_TEXTURE_ACCESSES: StorageTextureAccess[] = ["write-only", "read-only", "read-write"];
export const SAMPLER_BINDING_TYPES: SamplerBindingType[] = ["filtering", "non-filtering", "comparison"];
export const ADDRESS_MODES: AddressMode[] = ["clamp-to-edge", "repeat", "mirror-repeat"];
export const FILTER_MODES: FilterMode[] = ["nearest", "linear"];
export const COMPARE_FUNCTIONS: CompareFunction[] = [
  "never", "less", "equal", "less-equal", "greater", "not-equal", "greater-equal", "always",
];

// Each function returns the value for the WebGPU default when given undefined.
// The enums without a BindingNotUsed entry start at 1, those with one at 2.

/** Default "2d". */
export function textureDimensionValue(value: TextureDimension | undefined): number {
  return TEXTURE_DIMENSIONS.indexOf(value ?? "2d") + 1;
}

/** 0 (undefined) lets a view take the texture's dimension. */
export function textureViewDimensionValue(value: TextureViewDimension | undefined): number {
  return value === undefined ? 0 : TEXTURE_VIEW_DIMENSIONS.indexOf(value) + 1;
}

/** Default "all". */
export function textureAspectValue(value: TextureAspect | undefined): number {
  return TEXTURE_ASPECTS.indexOf(value ?? "all") + 1;
}

/** Default "float". */
export function textureSampleTypeValue(value: TextureSampleType | undefined): number {
  return TEXTURE_SAMPLE_TYPES.indexOf(value ?? "float") + 2;
}

/** Default "write-only". */
export function storageTextureAccessValue(value: StorageTextureAccess | undefined): number {
  return STORAGE_TEXTURE_ACCESSES.indexOf(value ?? "write-only") + 2;
}

/** Default "filtering". */
export function samplerBindingTypeValue(value: SamplerBindingType | undefined): number {
  return SAMPLER_BINDING_TYPES.indexOf(value ?? "filtering") + 2;
}

/** Default "clamp-to-edge". */
export function addressModeValue(value: AddressMode | undefined): number {
  return ADDRESS_MODES.indexOf(value ?? "clamp-to-edge") + 1;
}

/** Default "nearest"; also serves MipmapFilterMode, which has the same values. */
export function filterModeValue(value: FilterMode | undefined): number {
  return FILTER_MODES.indexOf(value ?? "nearest") + 1;
}

/** 0 (undefined) for a sampler that does not compare. */
export function compareFunctionValue(value: CompareFunction | undefined): number {
  return value === undefined ? 0 : COMPARE_FUNCTIONS.indexOf(value) + 1;
}
