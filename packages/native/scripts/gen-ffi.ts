// Generates the scriptc FFI manifest (ffi.json) and the matching TypeScript
// declarations (src/ffi.generated.ts) from one table, so the two cannot drift.
// The C side is native/chg.c; test/ffi.test.ts checks its signatures against
// this table.
//
//   bun run scripts/gen-ffi.ts
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

export type Scalar = "f64" | "i32" | "u32" | "bool";
export type Value = Scalar | "string" | "bytes";
export type Callback = { callback: string; params: [string, Value][] };
export type Param = [string, Value | Callback];
export type Fn = { name: string; symbol: string; params: Param[]; returns: Scalar | "void" };

const cb = (id: string, ...params: [string, Value][]): Callback => ({ callback: id, params });
const fn = (name: string, symbol: string, returns: Fn["returns"], ...params: Param[]): Fn => ({
  name,
  symbol,
  params,
  returns,
});

export const functions: Fn[] = [
  // errors and events
  fn("chgLastError", "chg_last_error", "i32", ["onText", cb("text", ["text", "string"])]),
  fn("chgTakeErrors", "chg_take_errors", "i32", [
    "onError",
    cb("error", ["device", "f64"], ["type", "i32"], ["message", "string"]),
  ]),
  fn("chgProcessEvents", "chg_process_events", "void"),

  // adapter
  fn("chgRequestAdapter", "chg_request_adapter", "f64", ["powerPreference", "u32"], ["backend", "u32"], [
    "forceFallback",
    "bool",
  ]),
  fn("chgAdapterInfo", "chg_adapter_info", "i32", ["adapter", "f64"], [
    "onField",
    cb("field", ["field", "i32"], ["value", "string"]),
  ]),
  fn("chgAdapterInfoNumber", "chg_adapter_info_number", "f64", ["adapter", "f64"], ["field", "i32"]),
  fn("chgAdapterFeatures", "chg_adapter_features", "i32", ["adapter", "f64"], [
    "onFeature",
    cb("feature", ["feature", "u32"]),
  ]),
  fn("chgDeviceFeatures", "chg_device_features", "i32", ["device", "f64"], [
    "onFeature",
    cb("feature", ["feature", "u32"]),
  ]),
  fn("chgLimitCount", "chg_limit_count", "i32"),
  fn("chgAdapterLimit", "chg_adapter_limit", "f64", ["adapter", "f64"], ["field", "i32"]),
  fn("chgDeviceLimit", "chg_device_limit", "f64", ["device", "f64"], ["field", "i32"]),

  // device
  fn("chgRequestFeature", "chg_request_feature", "void", ["feature", "u32"]),
  fn("chgRequestLimit", "chg_request_limit", "void", ["field", "i32"], ["value", "f64"]),
  fn("chgAdapterRequestDevice", "chg_adapter_request_device", "f64", ["adapter", "f64"], ["label", "string"]),
  fn("chgDeviceGetQueue", "chg_device_get_queue", "f64", ["device", "f64"]),
  fn("chgDeviceDestroy", "chg_device_destroy", "void", ["device", "f64"]),
  fn("chgDevicePushErrorScope", "chg_device_push_error_scope", "void", ["device", "f64"], ["filter", "u32"]),
  fn("chgDevicePopErrorScope", "chg_device_pop_error_scope", "i32", ["device", "f64"], [
    "onError",
    cb("scope", ["type", "i32"], ["message", "string"]),
  ]),

  // buffers
  fn(
    "chgDeviceCreateBuffer",
    "chg_device_create_buffer",
    "f64",
    ["device", "f64"],
    ["size", "f64"],
    ["usage", "u32"],
    ["mappedAtCreation", "bool"],
    ["label", "string"],
  ),
  fn("chgBufferDestroy", "chg_buffer_destroy", "void", ["buffer", "f64"]),
  fn("chgBufferMap", "chg_buffer_map", "i32", ["buffer", "f64"], ["mode", "u32"], ["offset", "f64"], ["size", "f64"]),
  fn("chgBufferReadMapped", "chg_buffer_read_mapped", "i32", ["buffer", "f64"], ["offset", "f64"], ["size", "f64"], [
    "onData",
    cb("data", ["data", "bytes"]),
  ]),
  fn("chgBufferWriteMapped", "chg_buffer_write_mapped", "i32", ["buffer", "f64"], ["offset", "f64"], [
    "data",
    "bytes",
  ]),
  fn("chgBufferUnmap", "chg_buffer_unmap", "void", ["buffer", "f64"]),

  // textures, texture views, samplers
  fn("chgTextureViewFormatPush", "chg_texture_view_format_push", "void", ["format", "u32"]),
  fn(
    "chgDeviceCreateTexture",
    "chg_device_create_texture",
    "f64",
    ["device", "f64"],
    ["dimension", "u32"],
    ["width", "u32"],
    ["height", "u32"],
    ["depthOrArrayLayers", "u32"],
    ["format", "u32"],
    ["usage", "u32"],
    ["mipLevelCount", "u32"],
    ["sampleCount", "u32"],
    ["label", "string"],
  ),
  fn("chgTextureDestroy", "chg_texture_destroy", "void", ["texture", "f64"]),
  fn(
    "chgTextureCreateView",
    "chg_texture_create_view",
    "f64",
    ["texture", "f64"],
    ["format", "u32"],
    ["dimension", "u32"],
    ["baseMipLevel", "u32"],
    ["mipLevelCount", "u32"],
    ["baseArrayLayer", "u32"],
    ["arrayLayerCount", "u32"],
    ["aspect", "u32"],
    ["usage", "u32"],
    ["label", "string"],
  ),
  fn(
    "chgDeviceCreateSampler",
    "chg_device_create_sampler",
    "f64",
    ["device", "f64"],
    ["addressModeU", "u32"],
    ["addressModeV", "u32"],
    ["addressModeW", "u32"],
    ["magFilter", "u32"],
    ["minFilter", "u32"],
    ["mipmapFilter", "u32"],
    ["lodMinClamp", "f64"],
    ["lodMaxClamp", "f64"],
    ["compare", "u32"],
    ["maxAnisotropy", "u32"],
    ["label", "string"],
  ),

  // texel copy endpoints
  fn(
    "chgCopyTexture",
    "chg_copy_texture",
    "void",
    ["slot", "i32"],
    ["texture", "f64"],
    ["mipLevel", "u32"],
    ["x", "u32"],
    ["y", "u32"],
    ["z", "u32"],
    ["aspect", "u32"],
  ),
  fn(
    "chgCopyBuffer",
    "chg_copy_buffer",
    "void",
    ["slot", "i32"],
    ["buffer", "f64"],
    ["offset", "f64"],
    ["bytesPerRow", "u32"],
    ["rowsPerImage", "u32"],
  ),
  fn("chgCopyExtent", "chg_copy_extent", "void", ["width", "u32"], ["height", "u32"], ["depthOrArrayLayers", "u32"]),

  // queue
  fn(
    "chgQueueWriteBuffer",
    "chg_queue_write_buffer",
    "void",
    ["queue", "f64"],
    ["buffer", "f64"],
    ["offset", "f64"],
    ["data", "bytes"],
  ),
  fn(
    "chgQueueWriteTexture",
    "chg_queue_write_texture",
    "void",
    ["queue", "f64"],
    ["data", "bytes"],
    ["offset", "f64"],
    ["bytesPerRow", "u32"],
    ["rowsPerImage", "u32"],
  ),
  fn(
    "chgQueueWriteImage",
    "chg_queue_write_image",
    "i32",
    ["queue", "f64"],
    ["image", "f64"],
    ["originX", "u32"],
    ["originY", "u32"],
    ["flipY", "bool"],
    ["premultiply", "bool"],
  ),
  fn("chgSubmitPush", "chg_submit_push", "void", ["commandBuffer", "f64"]),
  fn("chgQueueSubmit", "chg_queue_submit", "void", ["queue", "f64"]),
  fn("chgQueueWorkDone", "chg_queue_work_done", "i32", ["queue", "f64"]),

  // shaders
  fn(
    "chgDeviceCreateShaderModule",
    "chg_device_create_shader_module",
    "f64",
    ["device", "f64"],
    ["code", "string"],
    ["label", "string"],
  ),
  fn("chgShaderCompilationInfo", "chg_shader_compilation_info", "i32", ["module", "f64"], [
    "onMessage",
    cb(
      "message",
      ["type", "i32"],
      ["line", "f64"],
      ["column", "f64"],
      ["offset", "f64"],
      ["length", "f64"],
      ["message", "string"],
    ),
  ]),

  // layouts, pipelines, bind groups
  fn(
    "chgBglBuffer",
    "chg_bgl_buffer",
    "void",
    ["binding", "u32"],
    ["visibility", "u32"],
    ["type", "u32"],
    ["hasDynamicOffset", "bool"],
    ["minBindingSize", "f64"],
  ),
  fn("chgBglSampler", "chg_bgl_sampler", "void", ["binding", "u32"], ["visibility", "u32"], ["type", "u32"]),
  fn(
    "chgBglTexture",
    "chg_bgl_texture",
    "void",
    ["binding", "u32"],
    ["visibility", "u32"],
    ["sampleType", "u32"],
    ["viewDimension", "u32"],
    ["multisampled", "bool"],
  ),
  fn(
    "chgBglStorageTexture",
    "chg_bgl_storage_texture",
    "void",
    ["binding", "u32"],
    ["visibility", "u32"],
    ["access", "u32"],
    ["format", "u32"],
    ["viewDimension", "u32"],
  ),
  fn("chgDeviceCreateBindGroupLayout", "chg_device_create_bind_group_layout", "f64", ["device", "f64"], [
    "label",
    "string",
  ]),
  fn("chgPipelineLayoutPush", "chg_pipeline_layout_push", "void", ["bindGroupLayout", "f64"]),
  fn("chgDeviceCreatePipelineLayout", "chg_device_create_pipeline_layout", "f64", ["device", "f64"], [
    "label",
    "string",
  ]),
  fn("chgConstantPush", "chg_constant_push", "void", ["key", "string"], ["value", "f64"]),
  fn(
    "chgDeviceCreateComputePipeline",
    "chg_device_create_compute_pipeline",
    "f64",
    ["device", "f64"],
    ["layout", "f64"],
    ["module", "f64"],
    ["entryPoint", "string"],
    ["label", "string"],
    ["reportFailure", "bool"],
  ),
  fn(
    "chgComputePipelineGetBindGroupLayout",
    "chg_compute_pipeline_get_bind_group_layout",
    "f64",
    ["pipeline", "f64"],
    ["index", "u32"],
  ),
  fn(
    "chgBindGroupBuffer",
    "chg_bind_group_buffer",
    "void",
    ["binding", "u32"],
    ["buffer", "f64"],
    ["offset", "f64"],
    ["size", "f64"],
  ),
  fn("chgBindGroupSampler", "chg_bind_group_sampler", "void", ["binding", "u32"], ["sampler", "f64"]),
  fn("chgBindGroupTextureView", "chg_bind_group_texture_view", "void", ["binding", "u32"], ["textureView", "f64"]),
  fn(
    "chgDeviceCreateBindGroup",
    "chg_device_create_bind_group",
    "f64",
    ["device", "f64"],
    ["layout", "f64"],
    ["label", "string"],
  ),

  // query sets
  fn(
    "chgDeviceCreateQuerySet",
    "chg_device_create_query_set",
    "f64",
    ["device", "f64"],
    ["type", "u32"],
    ["count", "u32"],
    ["label", "string"],
  ),
  fn("chgQuerySetDestroy", "chg_query_set_destroy", "void", ["querySet", "f64"]),

  // command encoding
  fn("chgDeviceCreateCommandEncoder", "chg_device_create_command_encoder", "f64", ["device", "f64"], [
    "label",
    "string",
  ]),
  fn(
    "chgEncoderBeginComputePass",
    "chg_encoder_begin_compute_pass",
    "f64",
    ["encoder", "f64"],
    ["label", "string"],
    ["querySet", "f64"],
    ["beginIndex", "u32"],
    ["endIndex", "u32"],
  ),
  fn(
    "chgEncoderCopyBufferToBuffer",
    "chg_encoder_copy_buffer_to_buffer",
    "void",
    ["encoder", "f64"],
    ["source", "f64"],
    ["sourceOffset", "f64"],
    ["destination", "f64"],
    ["destinationOffset", "f64"],
    ["size", "f64"],
  ),
  fn("chgEncoderCopyBufferToTexture", "chg_encoder_copy_buffer_to_texture", "void", ["encoder", "f64"]),
  fn("chgEncoderCopyTextureToBuffer", "chg_encoder_copy_texture_to_buffer", "void", ["encoder", "f64"]),
  fn("chgEncoderCopyTextureToTexture", "chg_encoder_copy_texture_to_texture", "void", ["encoder", "f64"]),
  fn(
    "chgEncoderClearBuffer",
    "chg_encoder_clear_buffer",
    "void",
    ["encoder", "f64"],
    ["buffer", "f64"],
    ["offset", "f64"],
    ["size", "f64"],
  ),
  fn(
    "chgEncoderResolveQuerySet",
    "chg_encoder_resolve_query_set",
    "void",
    ["encoder", "f64"],
    ["querySet", "f64"],
    ["first", "u32"],
    ["count", "u32"],
    ["destination", "f64"],
    ["destinationOffset", "f64"],
  ),
  fn("chgEncoderFinish", "chg_encoder_finish", "f64", ["encoder", "f64"], ["label", "string"]),
  fn("chgPassSetPipeline", "chg_pass_set_pipeline", "void", ["pass", "f64"], ["pipeline", "f64"]),
  fn("chgDynamicOffsetPush", "chg_dynamic_offset_push", "void", ["offset", "u32"]),
  fn("chgPassSetBindGroup", "chg_pass_set_bind_group", "void", ["pass", "f64"], ["index", "u32"], ["group", "f64"]),
  fn("chgPassDispatch", "chg_pass_dispatch", "void", ["pass", "f64"], ["x", "u32"], ["y", "u32"], ["z", "u32"]),
  fn("chgPassDispatchIndirect", "chg_pass_dispatch_indirect", "void", ["pass", "f64"], ["buffer", "f64"], [
    "offset",
    "f64",
  ]),
  fn("chgPassEnd", "chg_pass_end", "void", ["pass", "f64"]),

  // decoded images
  fn("chgImageDecode", "chg_image_decode", "f64", ["data", "bytes"]),
  fn("chgImageWidth", "chg_image_width", "u32", ["image", "f64"]),
  fn("chgImageHeight", "chg_image_height", "u32", ["image", "f64"]),
  fn("chgImageRead", "chg_image_read", "void", ["image", "f64"], ["onData", cb("data", ["data", "bytes"])]),
  fn("chgImageFree", "chg_image_free", "void", ["image", "f64"]),

  // lifetime
  fn("chgRelease", "chg_release", "void", ["kind", "i32"], ["handle", "f64"]),
];

const TS_TYPE: Record<Value | "void", string> = {
  f64: "number",
  i32: "number",
  u32: "number",
  bool: "boolean",
  string: "string",
  bytes: "Uint8Array",
  void: "void",
};

function manifestParams(params: Param[]): unknown[] {
  return params.flatMap(([, type]) => {
    if (typeof type === "string") return [type];
    return [
      {
        callback: {
          id: type.callback,
          params: [...type.params.map(([, value]) => value), { context: type.callback }],
          returns: "void",
          lifetime: "call",
        },
      },
      { context: type.callback },
    ];
  });
}

function tsParam([name, type]: Param): string {
  if (typeof type === "string") return `${name}: ${TS_TYPE[type]}`;
  const inner = type.params.map(([n, v]) => `${n}: ${TS_TYPE[v]}`).join(", ");
  return `${name}: (${inner}) => void`;
}

function generate(): void {
  const root = resolve(import.meta.dir, "..");
  const manifest = {
    ffi_format: 3,
    functions: functions.map((f) => ({
      name: f.name,
      symbol: f.symbol,
      params: manifestParams(f.params),
      returns: f.returns,
    })),
    // libchg.a first: the archives after it resolve its references.
    libraries: ["./build/libchg.a", "./vendor/libwebp/lib/libwebpdecoder.a", "./vendor/dawn/lib64/libwebgpu_dawn.a"],
    // Dawn's CMake export lists dl, rt and Threads; the archive is C++ built
    // against libstdc++.
    system_libraries: ["stdc++", "m", "dl", "rt", "pthread"],
  };
  writeFileSync(resolve(root, "ffi.json"), JSON.stringify(manifest, null, 2) + "\n");

  const declarations = functions
    .map((f) => `export declare function ${f.name}(${f.params.map(tsParam).join(", ")}): ${TS_TYPE[f.returns]};`)
    .join("\n");
  writeFileSync(
    resolve(root, "src/ffi.generated.ts"),
    `// THIS FILE IS AUTO-GENERATED - DO NOT EDIT
// Generated by scripts/gen-ffi.ts together with ffi.json. Every function in
// the manifest must be declared in the program, so exes that link ffi.json
// import this module (through gpu.ts) even when they call only a subset.

${declarations}
`,
  );
  console.log(`gen-ffi: ${functions.length} functions -> ffi.json, src/ffi.generated.ts`);
}

if (import.meta.main) generate();
