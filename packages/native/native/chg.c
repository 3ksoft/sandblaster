// chg — a flat C surface over Dawn's webgpu.h, shaped for scriptc FFI.
//
// scriptc FFI (ffi_format 3) passes only scalars (f64/i32/u32/u8/bool),
// borrowed strings/bytes and call-scoped callbacks. Everything here follows
// from that:
//
//  - Handles are WebGPU object pointers carried as doubles. x86-64 user-space
//    addresses are < 2^47, so the round trip through f64 is exact.
//  - Descriptors with arrays (bind group [layout] entries, pipeline layouts,
//    pipeline constants, dynamic offsets, submits, device features/limits,
//    texture view formats) and texel copy endpoints are staged through small
//    builder calls and consumed by the call that follows. The builders are
//    process-global: one script thread, no nesting.
//  - Decoded images stay native (image.c): TS holds a handle and the size,
//    and the pixels go to a texture without crossing the FFI.
//  - Every asynchronous WebGPU operation is completed inside the call with
//    WGPUCallbackMode_WaitAnyOnly + wgpuInstanceWaitAny. The TS layer wraps
//    the result in a resolved promise.
//  - Data flows native -> TS only through callbacks with `bytes`/`string`
//    params, which scriptc copies before the closure runs. Borrowed outbound
//    buffers are never written.
#include <pthread.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <webgpu/webgpu.h>

#include "image.h"

#define H(p) ((double)(uintptr_t)(p))
#define P(T, h) ((T)(uintptr_t)(h))

typedef void (*chg_str_cb)(const uint8_t *s, size_t n, void *ctx);
typedef void (*chg_u32_cb)(uint32_t value, void *ctx);
typedef void (*chg_field_cb)(int32_t field, const uint8_t *s, size_t n, void *ctx);
typedef void (*chg_error_cb)(int32_t type, const uint8_t *s, size_t n, void *ctx);
typedef void (*chg_device_error_cb)(double device, int32_t type, const uint8_t *s, size_t n, void *ctx);
typedef void (*chg_bytes_cb)(const uint8_t *p, size_t n, void *ctx);
typedef void (*chg_message_cb)(int32_t type, double line, double column, double offset, double length,
                               const uint8_t *s, size_t n, void *ctx);

static WGPUStringView sv(const uint8_t *s, size_t n) {
  WGPUStringView v = {(const char *)s, n};
  return v;
}

static size_t sv_len(WGPUStringView v) {
  if (!v.data) return 0;
  return v.length == WGPU_STRLEN ? strlen(v.data) : v.length;
}

// ---------------------------------------------------------------------------
// Instance and blocking waits

static WGPUInstance g_instance;

static int ensure_instance(void) {
  if (g_instance) return 1;
  WGPUInstanceFeatureName features[] = {WGPUInstanceFeatureName_TimedWaitAny};
  WGPUInstanceDescriptor desc = WGPU_INSTANCE_DESCRIPTOR_INIT;
  desc.requiredFeatureCount = 1;
  desc.requiredFeatures = features;
  g_instance = wgpuCreateInstance(&desc);
  return g_instance != NULL;
}

static void wait_future(WGPUFuture future) {
  WGPUFutureWaitInfo info = {future, 0};
  wgpuInstanceWaitAny(g_instance, 1, &info, UINT64_MAX);
  // Ticks every device: Dawn frees completed upload staging and other deferred
  // allocations on tick, and WaitAny alone does not tick. Without this the
  // writeBuffer staging for a whole model load stays resident until some
  // later tick (hundreds of MiB of RSS).
  wgpuInstanceProcessEvents(g_instance);
}

// Last failure message of a call that reports failure by returning 0 (adapter
// and device requests, async pipeline creation, buffer mapping).
static char g_last_error[4096];

static void set_last_error(const char *prefix, WGPUStringView message) {
  size_t n = sv_len(message);
  snprintf(g_last_error, sizeof g_last_error, "%s%.*s", prefix, (int)n, message.data ? message.data : "");
}

int32_t chg_last_error(chg_str_cb cb, void *ctx) {
  size_t n = strlen(g_last_error);
  cb((const uint8_t *)g_last_error, n, ctx);
  return (int32_t)n;
}

// ---------------------------------------------------------------------------
// Uncaptured errors and device loss
//
// Dawn reports these through callbacks that may fire outside any chg_* call
// (device loss is registered AllowSpontaneous), so they are queued under a
// lock and drained by chg_take_errors from the script thread.

typedef struct PendingError {
  double device;
  int32_t type;  // WGPUErrorType; 0 marks a device-lost record
  char *message;
} PendingError;

static pthread_mutex_t g_errors_lock = PTHREAD_MUTEX_INITIALIZER;
static PendingError g_errors[256];
static int g_error_count;
static int g_errors_dropped;

static void queue_error(double device, int32_t type, WGPUStringView message) {
  size_t n = sv_len(message);
  char *copy = malloc(n + 1);
  if (copy) {
    memcpy(copy, message.data ? message.data : "", n);
    copy[n] = 0;
  }
  pthread_mutex_lock(&g_errors_lock);
  if (g_error_count < (int)(sizeof g_errors / sizeof g_errors[0])) {
    g_errors[g_error_count++] = (PendingError){device, type, copy};
    copy = NULL;
  } else {
    g_errors_dropped++;
  }
  pthread_mutex_unlock(&g_errors_lock);
  free(copy);
}

static void on_uncaptured_error(WGPUDevice const *device, WGPUErrorType type, WGPUStringView message,
                                void *u1, void *u2) {
  (void)u1;
  (void)u2;
  queue_error(device ? H(*device) : 0, (int32_t)type, message);
}

static void on_device_lost(WGPUDevice const *device, WGPUDeviceLostReason reason, WGPUStringView message,
                           void *u1, void *u2) {
  (void)u1;
  (void)u2;
  // Destroyed is the expected end of a device the program destroyed itself.
  if (reason == WGPUDeviceLostReason_Destroyed || reason == WGPUDeviceLostReason_CallbackCancelled) return;
  queue_error(device ? H(*device) : 0, 0, message);
}

// Drains queued errors into cb(device, type, message). Returns how many were
// delivered (dropped overflow is reported as one synthetic entry).
int32_t chg_take_errors(chg_device_error_cb cb, void *ctx) {
  PendingError local[256];
  int count, dropped;
  pthread_mutex_lock(&g_errors_lock);
  count = g_error_count;
  dropped = g_errors_dropped;
  memcpy(local, g_errors, sizeof(PendingError) * (size_t)count);
  g_error_count = 0;
  g_errors_dropped = 0;
  pthread_mutex_unlock(&g_errors_lock);
  for (int i = 0; i < count; i++) {
    const char *m = local[i].message ? local[i].message : "";
    cb(local[i].device, local[i].type, (const uint8_t *)m, strlen(m), ctx);
    free(local[i].message);
  }
  if (dropped > 0) {
    char note[96];
    int n = snprintf(note, sizeof note, "chg: %d further WebGPU errors were dropped", dropped);
    cb(0, (int32_t)WGPUErrorType_Unknown, (const uint8_t *)note, (size_t)n, ctx);
    count++;
  }
  return count;
}

void chg_process_events(void) {
  if (g_instance) wgpuInstanceProcessEvents(g_instance);
}

// ---------------------------------------------------------------------------
// Adapter

static WGPUAdapter g_adapter_result;

static void on_adapter(WGPURequestAdapterStatus status, WGPUAdapter adapter, WGPUStringView message, void *u1,
                       void *u2) {
  (void)u1;
  (void)u2;
  if (status == WGPURequestAdapterStatus_Success) {
    g_adapter_result = adapter;
  } else {
    set_last_error("requestAdapter: ", message);
  }
}

// powerPreference: 0 undefined, 1 low-power, 2 high-performance.
// Linux defaults to Vulkan. Dawn can otherwise select its Null testing backend
// when the Vulkan loader is missing, leaving compute output unwritten.
double chg_request_adapter(uint32_t power_preference, uint32_t backend, uint8_t force_fallback) {
  g_last_error[0] = 0;
  if (!ensure_instance()) {
    snprintf(g_last_error, sizeof g_last_error, "wgpuCreateInstance failed");
    return 0;
  }
  WGPURequestAdapterOptions options = WGPU_REQUEST_ADAPTER_OPTIONS_INIT;
  options.powerPreference = (WGPUPowerPreference)power_preference;
  options.backendType = (WGPUBackendType)backend;
#ifdef __linux__
  if (backend == 0) options.backendType = WGPUBackendType_Vulkan;
#endif
  options.forceFallbackAdapter = force_fallback ? 1 : 0;
  WGPURequestAdapterCallbackInfo info = WGPU_REQUEST_ADAPTER_CALLBACK_INFO_INIT;
  info.mode = WGPUCallbackMode_WaitAnyOnly;
  info.callback = on_adapter;
  g_adapter_result = NULL;
  wait_future(wgpuInstanceRequestAdapter(g_instance, &options, info));
  return H(g_adapter_result);
}

// Info strings: 0 vendor, 1 architecture, 2 device, 3 description.
int32_t chg_adapter_info(double adapter, chg_field_cb cb, void *ctx) {
  WGPUAdapterInfo info = WGPU_ADAPTER_INFO_INIT;
  if (wgpuAdapterGetInfo(P(WGPUAdapter, adapter), &info) != WGPUStatus_Success) return 0;
  WGPUStringView fields[4] = {info.vendor, info.architecture, info.device, info.description};
  for (int i = 0; i < 4; i++) {
    cb(i, (const uint8_t *)(fields[i].data ? fields[i].data : ""), sv_len(fields[i]), ctx);
  }
  wgpuAdapterInfoFreeMembers(info);
  return 1;
}

// Numeric info: 0 backendType, 1 adapterType, 2 vendorID, 3 deviceID,
// 4 subgroupMinSize, 5 subgroupMaxSize.
double chg_adapter_info_number(double adapter, int32_t field) {
  WGPUAdapterInfo info = WGPU_ADAPTER_INFO_INIT;
  if (wgpuAdapterGetInfo(P(WGPUAdapter, adapter), &info) != WGPUStatus_Success) return -1;
  double value = -1;
  switch (field) {
    case 0: value = info.backendType; break;
    case 1: value = info.adapterType; break;
    case 2: value = info.vendorID; break;
    case 3: value = info.deviceID; break;
    case 4: value = info.subgroupMinSize; break;
    case 5: value = info.subgroupMaxSize; break;
  }
  wgpuAdapterInfoFreeMembers(info);
  return value;
}

int32_t chg_adapter_features(double adapter, chg_u32_cb cb, void *ctx) {
  WGPUSupportedFeatures features = {0};
  wgpuAdapterGetFeatures(P(WGPUAdapter, adapter), &features);
  for (size_t i = 0; i < features.featureCount; i++) cb((uint32_t)features.features[i], ctx);
  int32_t count = (int32_t)features.featureCount;
  wgpuSupportedFeaturesFreeMembers(features);
  return count;
}

int32_t chg_device_features(double device, chg_u32_cb cb, void *ctx) {
  WGPUSupportedFeatures features = {0};
  wgpuDeviceGetFeatures(P(WGPUDevice, device), &features);
  for (size_t i = 0; i < features.featureCount; i++) cb((uint32_t)features.features[i], ctx);
  int32_t count = (int32_t)features.featureCount;
  wgpuSupportedFeaturesFreeMembers(features);
  return count;
}

// ---------------------------------------------------------------------------
// Limits, addressed by field index in WGPULimits declaration order.

typedef struct LimitField {
  size_t offset;
  int is64;
} LimitField;

#define LIMIT32(name) {offsetof(WGPULimits, name), 0}
#define LIMIT64(name) {offsetof(WGPULimits, name), 1}

static const LimitField g_limit_fields[] = {
    LIMIT32(maxTextureDimension1D),
    LIMIT32(maxTextureDimension2D),
    LIMIT32(maxTextureDimension3D),
    LIMIT32(maxTextureArrayLayers),
    LIMIT32(maxBindGroups),
    LIMIT32(maxBindGroupsPlusVertexBuffers),
    LIMIT32(maxBindingsPerBindGroup),
    LIMIT32(maxDynamicUniformBuffersPerPipelineLayout),
    LIMIT32(maxDynamicStorageBuffersPerPipelineLayout),
    LIMIT32(maxSampledTexturesPerShaderStage),
    LIMIT32(maxSamplersPerShaderStage),
    LIMIT32(maxStorageBuffersPerShaderStage),
    LIMIT32(maxStorageTexturesPerShaderStage),
    LIMIT32(maxUniformBuffersPerShaderStage),
    LIMIT64(maxUniformBufferBindingSize),
    LIMIT64(maxStorageBufferBindingSize),
    LIMIT32(minUniformBufferOffsetAlignment),
    LIMIT32(minStorageBufferOffsetAlignment),
    LIMIT32(maxVertexBuffers),
    LIMIT64(maxBufferSize),
    LIMIT32(maxVertexAttributes),
    LIMIT32(maxVertexBufferArrayStride),
    LIMIT32(maxInterStageShaderVariables),
    LIMIT32(maxColorAttachments),
    LIMIT32(maxColorAttachmentBytesPerSample),
    LIMIT32(maxComputeWorkgroupStorageSize),
    LIMIT32(maxComputeInvocationsPerWorkgroup),
    LIMIT32(maxComputeWorkgroupSizeX),
    LIMIT32(maxComputeWorkgroupSizeY),
    LIMIT32(maxComputeWorkgroupSizeZ),
    LIMIT32(maxComputeWorkgroupsPerDimension),
    LIMIT32(maxImmediateSize),
};

#define LIMIT_COUNT ((int32_t)(sizeof g_limit_fields / sizeof g_limit_fields[0]))

static double limit_get(const WGPULimits *limits, int32_t field) {
  if (field < 0 || field >= LIMIT_COUNT) return -1;
  const char *base = (const char *)limits + g_limit_fields[field].offset;
  if (g_limit_fields[field].is64) return (double)*(const uint64_t *)base;
  return (double)*(const uint32_t *)base;
}

static void limit_set(WGPULimits *limits, int32_t field, double value) {
  if (field < 0 || field >= LIMIT_COUNT) return;
  char *base = (char *)limits + g_limit_fields[field].offset;
  if (g_limit_fields[field].is64) {
    *(uint64_t *)base = (uint64_t)value;
  } else {
    *(uint32_t *)base = (uint32_t)value;
  }
}

static void limits_undefined(WGPULimits *limits) {
  for (int32_t i = 0; i < LIMIT_COUNT; i++) {
    char *base = (char *)limits + g_limit_fields[i].offset;
    if (g_limit_fields[i].is64) {
      *(uint64_t *)base = WGPU_LIMIT_U64_UNDEFINED;
    } else {
      *(uint32_t *)base = WGPU_LIMIT_U32_UNDEFINED;
    }
  }
}

int32_t chg_limit_count(void) { return LIMIT_COUNT; }

double chg_adapter_limit(double adapter, int32_t field) {
  WGPULimits limits = WGPU_LIMITS_INIT;
  if (wgpuAdapterGetLimits(P(WGPUAdapter, adapter), &limits) != WGPUStatus_Success) return -1;
  return limit_get(&limits, field);
}

double chg_device_limit(double device, int32_t field) {
  WGPULimits limits = WGPU_LIMITS_INIT;
  if (wgpuDeviceGetLimits(P(WGPUDevice, device), &limits) != WGPUStatus_Success) return -1;
  return limit_get(&limits, field);
}

// ---------------------------------------------------------------------------
// Device

static WGPUFeatureName g_req_features[64];
static size_t g_req_feature_count;
static WGPULimits g_req_limits;
static int g_req_limits_set;
static WGPUDevice g_device_result;

void chg_request_feature(uint32_t feature) {
  if (g_req_feature_count < sizeof g_req_features / sizeof g_req_features[0]) {
    g_req_features[g_req_feature_count++] = (WGPUFeatureName)feature;
  }
}

void chg_request_limit(int32_t field, double value) {
  if (!g_req_limits_set) {
    WGPULimits init = WGPU_LIMITS_INIT;
    g_req_limits = init;
    limits_undefined(&g_req_limits);
    g_req_limits_set = 1;
  }
  limit_set(&g_req_limits, field, value);
}

static void on_device(WGPURequestDeviceStatus status, WGPUDevice device, WGPUStringView message, void *u1,
                      void *u2) {
  (void)u1;
  (void)u2;
  if (status == WGPURequestDeviceStatus_Success) {
    g_device_result = device;
  } else {
    set_last_error("requestDevice: ", message);
  }
}

// Consumes chg_request_feature/chg_request_limit.
double chg_adapter_request_device(double adapter, const uint8_t *label, size_t label_len) {
  g_last_error[0] = 0;
  WGPUDeviceDescriptor desc = WGPU_DEVICE_DESCRIPTOR_INIT;
  desc.label = sv(label, label_len);
  desc.requiredFeatureCount = g_req_feature_count;
  desc.requiredFeatures = g_req_features;
  desc.requiredLimits = g_req_limits_set ? &g_req_limits : NULL;
  desc.uncapturedErrorCallbackInfo.callback = on_uncaptured_error;
  desc.deviceLostCallbackInfo.mode = WGPUCallbackMode_AllowSpontaneous;
  desc.deviceLostCallbackInfo.callback = on_device_lost;
  WGPURequestDeviceCallbackInfo info = WGPU_REQUEST_DEVICE_CALLBACK_INFO_INIT;
  info.mode = WGPUCallbackMode_WaitAnyOnly;
  info.callback = on_device;
  g_device_result = NULL;
  wait_future(wgpuAdapterRequestDevice(P(WGPUAdapter, adapter), &desc, info));
  g_req_feature_count = 0;
  g_req_limits_set = 0;
  return H(g_device_result);
}

double chg_device_get_queue(double device) { return H(wgpuDeviceGetQueue(P(WGPUDevice, device))); }

void chg_device_destroy(double device) { wgpuDeviceDestroy(P(WGPUDevice, device)); }

void chg_device_push_error_scope(double device, uint32_t filter) {
  wgpuDevicePushErrorScope(P(WGPUDevice, device), (WGPUErrorFilter)filter);
}

typedef struct PopResult {
  WGPUPopErrorScopeStatus status;
  WGPUErrorType type;
  char message[4096];
} PopResult;

static void on_pop_error_scope(WGPUPopErrorScopeStatus status, WGPUErrorType type, WGPUStringView message,
                               void *u1, void *u2) {
  (void)u2;
  PopResult *result = u1;
  result->status = status;
  result->type = type;
  size_t n = sv_len(message);
  snprintf(result->message, sizeof result->message, "%.*s", (int)n, message.data ? message.data : "");
}

// Returns the WGPUErrorType (1 = NoError) and reports an error through cb.
// A failed pop (empty stack, lost device) returns -1 with the reason in cb.
int32_t chg_device_pop_error_scope(double device, chg_error_cb cb, void *ctx) {
  PopResult result = {0};
  WGPUPopErrorScopeCallbackInfo info = WGPU_POP_ERROR_SCOPE_CALLBACK_INFO_INIT;
  info.mode = WGPUCallbackMode_WaitAnyOnly;
  info.callback = on_pop_error_scope;
  info.userdata1 = &result;
  wait_future(wgpuDevicePopErrorScope(P(WGPUDevice, device), info));
  if (result.status != WGPUPopErrorScopeStatus_Success) {
    cb(-1, (const uint8_t *)result.message, strlen(result.message), ctx);
    return -1;
  }
  if (result.type != WGPUErrorType_NoError) {
    cb((int32_t)result.type, (const uint8_t *)result.message, strlen(result.message), ctx);
  }
  return (int32_t)result.type;
}

// ---------------------------------------------------------------------------
// Buffers

double chg_device_create_buffer(double device, double size, uint32_t usage, uint8_t mapped_at_creation,
                                const uint8_t *label, size_t label_len) {
  WGPUBufferDescriptor desc = WGPU_BUFFER_DESCRIPTOR_INIT;
  desc.label = sv(label, label_len);
  desc.size = (uint64_t)size;
  desc.usage = (WGPUBufferUsage)usage;
  desc.mappedAtCreation = mapped_at_creation ? 1 : 0;
  return H(wgpuDeviceCreateBuffer(P(WGPUDevice, device), &desc));
}

void chg_buffer_destroy(double buffer) { wgpuBufferDestroy(P(WGPUBuffer, buffer)); }

static void on_map(WGPUMapAsyncStatus status, WGPUStringView message, void *u1, void *u2) {
  (void)u2;
  *(WGPUMapAsyncStatus *)u1 = status;
  if (status != WGPUMapAsyncStatus_Success) set_last_error("mapAsync: ", message);
}

// Returns WGPUMapAsyncStatus (1 = Success).
int32_t chg_buffer_map(double buffer, uint32_t mode, double offset, double size) {
  g_last_error[0] = 0;
  WGPUMapAsyncStatus status = WGPUMapAsyncStatus_Error;
  WGPUBufferMapCallbackInfo info = WGPU_BUFFER_MAP_CALLBACK_INFO_INIT;
  info.mode = WGPUCallbackMode_WaitAnyOnly;
  info.callback = on_map;
  info.userdata1 = &status;
  wait_future(wgpuBufferMapAsync(P(WGPUBuffer, buffer), (WGPUMapMode)mode, (size_t)offset, (size_t)size, info));
  return (int32_t)status;
}

// Copies a mapped range out through cb. Returns 0 when the range is not mapped.
int32_t chg_buffer_read_mapped(double buffer, double offset, double size, chg_bytes_cb cb, void *ctx) {
  const void *data = wgpuBufferGetConstMappedRange(P(WGPUBuffer, buffer), (size_t)offset, (size_t)size);
  if (!data) return 0;
  cb((const uint8_t *)data, (size_t)size, ctx);
  return 1;
}

// Copies bytes into a range mapped for writing (or mappedAtCreation).
int32_t chg_buffer_write_mapped(double buffer, double offset, const uint8_t *data, size_t len) {
  void *dst = wgpuBufferGetMappedRange(P(WGPUBuffer, buffer), (size_t)offset, len);
  if (!dst) return 0;
  memcpy(dst, data, len);
  return 1;
}

void chg_buffer_unmap(double buffer) { wgpuBufferUnmap(P(WGPUBuffer, buffer)); }

// ---------------------------------------------------------------------------
// Textures, texture views, samplers

static WGPUTextureFormat g_view_formats[16];
static size_t g_view_format_count;

void chg_texture_view_format_push(uint32_t format) {
  if (g_view_format_count < sizeof g_view_formats / sizeof g_view_formats[0]) {
    g_view_formats[g_view_format_count++] = (WGPUTextureFormat)format;
  }
}

// dimension: WGPUTextureDimension (1 1d, 2 2d, 3 3d); format: WGPUTextureFormat.
// Consumes chg_texture_view_format_push.
double chg_device_create_texture(double device, uint32_t dimension, uint32_t width, uint32_t height,
                                 uint32_t depth_or_array_layers, uint32_t format, uint32_t usage,
                                 uint32_t mip_level_count, uint32_t sample_count, const uint8_t *label,
                                 size_t label_len) {
  WGPUTextureDescriptor desc = WGPU_TEXTURE_DESCRIPTOR_INIT;
  desc.label = sv(label, label_len);
  desc.usage = (WGPUTextureUsage)usage;
  desc.dimension = (WGPUTextureDimension)dimension;
  desc.size.width = width;
  desc.size.height = height;
  desc.size.depthOrArrayLayers = depth_or_array_layers;
  desc.format = (WGPUTextureFormat)format;
  desc.mipLevelCount = mip_level_count;
  desc.sampleCount = sample_count;
  desc.viewFormatCount = g_view_format_count;
  desc.viewFormats = g_view_formats;
  WGPUTexture texture = wgpuDeviceCreateTexture(P(WGPUDevice, device), &desc);
  g_view_format_count = 0;
  return H(texture);
}

void chg_texture_destroy(double texture) { wgpuTextureDestroy(P(WGPUTexture, texture)); }

// format 0 and dimension 0 take the texture's; a count of 0xFFFFFFFF covers
// the remaining levels or layers; aspect: WGPUTextureAspect (1 all,
// 2 stencil-only, 3 depth-only); usage 0 takes the texture's.
double chg_texture_create_view(double texture, uint32_t format, uint32_t dimension, uint32_t base_mip_level,
                               uint32_t mip_level_count, uint32_t base_array_layer, uint32_t array_layer_count,
                               uint32_t aspect, uint32_t usage, const uint8_t *label, size_t label_len) {
  WGPUTextureViewDescriptor desc = WGPU_TEXTURE_VIEW_DESCRIPTOR_INIT;
  desc.label = sv(label, label_len);
  desc.format = (WGPUTextureFormat)format;
  desc.dimension = (WGPUTextureViewDimension)dimension;
  desc.baseMipLevel = base_mip_level;
  desc.mipLevelCount = mip_level_count;
  desc.baseArrayLayer = base_array_layer;
  desc.arrayLayerCount = array_layer_count;
  desc.aspect = (WGPUTextureAspect)aspect;
  desc.usage = (WGPUTextureUsage)usage;
  return H(wgpuTextureCreateView(P(WGPUTexture, texture), &desc));
}

// Address modes: WGPUAddressMode (1 clamp-to-edge, 2 repeat, 3 mirror-repeat).
// Filters: 1 nearest, 2 linear. compare: WGPUCompareFunction, 0 for a sampler
// that does not compare.
double chg_device_create_sampler(double device, uint32_t address_u, uint32_t address_v, uint32_t address_w,
                                 uint32_t mag_filter, uint32_t min_filter, uint32_t mipmap_filter,
                                 double lod_min_clamp, double lod_max_clamp, uint32_t compare,
                                 uint32_t max_anisotropy, const uint8_t *label, size_t label_len) {
  WGPUSamplerDescriptor desc = WGPU_SAMPLER_DESCRIPTOR_INIT;
  desc.label = sv(label, label_len);
  desc.addressModeU = (WGPUAddressMode)address_u;
  desc.addressModeV = (WGPUAddressMode)address_v;
  desc.addressModeW = (WGPUAddressMode)address_w;
  desc.magFilter = (WGPUFilterMode)mag_filter;
  desc.minFilter = (WGPUFilterMode)min_filter;
  desc.mipmapFilter = (WGPUMipmapFilterMode)mipmap_filter;
  desc.lodMinClamp = (float)lod_min_clamp;
  desc.lodMaxClamp = (float)lod_max_clamp;
  desc.compare = (WGPUCompareFunction)compare;
  desc.maxAnisotropy = (uint16_t)max_anisotropy;
  return H(wgpuDeviceCreateSampler(P(WGPUDevice, device), &desc));
}

// ---------------------------------------------------------------------------
// Texel copy endpoints, staged for the copy or write call that follows.
// Slot 0 is the source and slot 1 the destination.

static WGPUTexelCopyTextureInfo g_copy_texture[2];
static WGPUTexelCopyBufferInfo g_copy_buffer[2];
static WGPUExtent3D g_copy_extent;

// aspect: WGPUTextureAspect (1 all, 2 stencil-only, 3 depth-only).
void chg_copy_texture(int32_t slot, double texture, uint32_t mip_level, uint32_t x, uint32_t y, uint32_t z,
                      uint32_t aspect) {
  if (slot < 0 || slot > 1) return;
  WGPUTexelCopyTextureInfo info = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
  info.texture = P(WGPUTexture, texture);
  info.mipLevel = mip_level;
  info.origin.x = x;
  info.origin.y = y;
  info.origin.z = z;
  info.aspect = (WGPUTextureAspect)aspect;
  g_copy_texture[slot] = info;
}

// bytes_per_row and rows_per_image of 0xFFFFFFFF leave them undefined.
void chg_copy_buffer(int32_t slot, double buffer, double offset, uint32_t bytes_per_row, uint32_t rows_per_image) {
  if (slot < 0 || slot > 1) return;
  WGPUTexelCopyBufferInfo info = WGPU_TEXEL_COPY_BUFFER_INFO_INIT;
  info.buffer = P(WGPUBuffer, buffer);
  info.layout.offset = (uint64_t)offset;
  info.layout.bytesPerRow = bytes_per_row;
  info.layout.rowsPerImage = rows_per_image;
  g_copy_buffer[slot] = info;
}

void chg_copy_extent(uint32_t width, uint32_t height, uint32_t depth_or_array_layers) {
  g_copy_extent.width = width;
  g_copy_extent.height = height;
  g_copy_extent.depthOrArrayLayers = depth_or_array_layers;
}

// ---------------------------------------------------------------------------
// Queue

void chg_queue_write_buffer(double queue, double buffer, double offset, const uint8_t *data, size_t len) {
  wgpuQueueWriteBuffer(P(WGPUQueue, queue), P(WGPUBuffer, buffer), (uint64_t)offset, data, len);
}

// Writes data into the destination texture slot (chg_copy_texture slot 1)
// over the staged extent.
void chg_queue_write_texture(double queue, const uint8_t *data, size_t len, double offset, uint32_t bytes_per_row,
                             uint32_t rows_per_image) {
  WGPUTexelCopyBufferLayout layout = WGPU_TEXEL_COPY_BUFFER_LAYOUT_INIT;
  layout.offset = (uint64_t)offset;
  layout.bytesPerRow = bytes_per_row;
  layout.rowsPerImage = rows_per_image;
  wgpuQueueWriteTexture(P(WGPUQueue, queue), &g_copy_texture[1], data, len, &layout, &g_copy_extent);
}

// Writes the region of a decoded image (see chg_image_decode) that starts at
// (origin_x, origin_y) and has the staged extent into the destination texture
// slot, as RGBA8 bytes. flip_y copies the region's rows bottom to top;
// premultiply multiplies color by alpha. Returns 0 with the reason in
// chg_last_error when the region leaves the image.
int32_t chg_queue_write_image(double queue, double image_handle, uint32_t origin_x, uint32_t origin_y,
                              uint8_t flip_y, uint8_t premultiply) {
  g_last_error[0] = 0;
  const ChgImage *image = P(const ChgImage *, image_handle);
  size_t w = g_copy_extent.width, h = g_copy_extent.height;
  if ((size_t)origin_x + w > image->width || (size_t)origin_y + h > image->height) {
    snprintf(g_last_error, sizeof g_last_error,
             "copyExternalImageToTexture: region %zux%zu at (%u, %u) exceeds the %ux%u image", w, h, origin_x,
             origin_y, image->width, image->height);
    return 0;
  }
  size_t stride = (size_t)image->width * 4;
  WGPUTexelCopyBufferLayout layout = WGPU_TEXEL_COPY_BUFFER_LAYOUT_INIT;
  if (!flip_y && !premultiply) {
    layout.offset = (size_t)origin_y * stride + (size_t)origin_x * 4;
    layout.bytesPerRow = (uint32_t)stride;
    wgpuQueueWriteTexture(P(WGPUQueue, queue), &g_copy_texture[1], image->rgba, stride * image->height, &layout,
                          &g_copy_extent);
    return 1;
  }
  size_t row = w * 4;
  uint8_t *pixels = malloc(row * h > 0 ? row * h : 1);
  if (!pixels) {
    snprintf(g_last_error, sizeof g_last_error, "copyExternalImageToTexture: out of memory");
    return 0;
  }
  for (size_t r = 0; r < h; r++) {
    size_t source_row = origin_y + (flip_y ? h - 1 - r : r);
    uint8_t *out = pixels + r * row;
    memcpy(out, image->rgba + source_row * stride + (size_t)origin_x * 4, row);
    if (premultiply) {
      for (size_t i = 0; i < row; i += 4) {
        unsigned a = out[i + 3];
        for (size_t c = 0; c < 3; c++) out[i + c] = (uint8_t)((out[i + c] * a + 127) / 255);
      }
    }
  }
  layout.bytesPerRow = (uint32_t)row;
  wgpuQueueWriteTexture(P(WGPUQueue, queue), &g_copy_texture[1], pixels, row * h, &layout, &g_copy_extent);
  free(pixels);
  return 1;
}

static WGPUCommandBuffer g_submit[64];
static size_t g_submit_count;

void chg_submit_push(double command_buffer) {
  if (g_submit_count < sizeof g_submit / sizeof g_submit[0]) {
    g_submit[g_submit_count++] = P(WGPUCommandBuffer, command_buffer);
  }
}

// Submits (and releases) everything pushed with chg_submit_push.
void chg_queue_submit(double queue) {
  wgpuQueueSubmit(P(WGPUQueue, queue), g_submit_count, g_submit);
  for (size_t i = 0; i < g_submit_count; i++) wgpuCommandBufferRelease(g_submit[i]);
  g_submit_count = 0;
}

static void on_work_done(WGPUQueueWorkDoneStatus status, WGPUStringView message, void *u1, void *u2) {
  (void)message;
  (void)u2;
  *(WGPUQueueWorkDoneStatus *)u1 = status;
}

// Returns WGPUQueueWorkDoneStatus (1 = Success).
int32_t chg_queue_work_done(double queue) {
  // An empty submit flushes writeBuffer uploads Dawn is still holding as
  // pending commands, so the wait below covers them and the tick in
  // wait_future can release their staging memory. Without it a model load
  // keeps every upload's host-visible staging alive (~700 MiB for LFM2).
  wgpuQueueSubmit(P(WGPUQueue, queue), 0, NULL);
  WGPUQueueWorkDoneStatus status = WGPUQueueWorkDoneStatus_Error;
  WGPUQueueWorkDoneCallbackInfo info = WGPU_QUEUE_WORK_DONE_CALLBACK_INFO_INIT;
  info.mode = WGPUCallbackMode_WaitAnyOnly;
  info.callback = on_work_done;
  info.userdata1 = &status;
  wait_future(wgpuQueueOnSubmittedWorkDone(P(WGPUQueue, queue), info));
  return (int32_t)status;
}

// ---------------------------------------------------------------------------
// Shaders

double chg_device_create_shader_module(double device, const uint8_t *code, size_t code_len,
                                       const uint8_t *label, size_t label_len) {
  WGPUShaderSourceWGSL wgsl = WGPU_SHADER_SOURCE_WGSL_INIT;
  wgsl.code = sv(code, code_len);
  WGPUShaderModuleDescriptor desc = WGPU_SHADER_MODULE_DESCRIPTOR_INIT;
  desc.nextInChain = &wgsl.chain;
  desc.label = sv(label, label_len);
  return H(wgpuDeviceCreateShaderModule(P(WGPUDevice, device), &desc));
}

typedef struct CompilationRequest {
  chg_message_cb cb;
  void *ctx;
  int32_t count;
} CompilationRequest;

static void on_compilation_info(WGPUCompilationInfoRequestStatus status, WGPUCompilationInfo const *info, void *u1,
                                void *u2) {
  (void)u2;
  CompilationRequest *request = u1;
  if (status != WGPUCompilationInfoRequestStatus_Success || !info) return;
  for (size_t i = 0; i < info->messageCount; i++) {
    const WGPUCompilationMessage *m = &info->messages[i];
    request->cb((int32_t)m->type, (double)m->lineNum, (double)m->linePos, (double)m->offset, (double)m->length,
                (const uint8_t *)(m->message.data ? m->message.data : ""), sv_len(m->message), request->ctx);
    request->count++;
  }
}

// Reports every compilation message through cb; returns the message count.
int32_t chg_shader_compilation_info(double module, chg_message_cb cb, void *ctx) {
  CompilationRequest request = {cb, ctx, 0};
  WGPUCompilationInfoCallbackInfo info = WGPU_COMPILATION_INFO_CALLBACK_INFO_INIT;
  info.mode = WGPUCallbackMode_WaitAnyOnly;
  info.callback = on_compilation_info;
  info.userdata1 = &request;
  wait_future(wgpuShaderModuleGetCompilationInfo(P(WGPUShaderModule, module), info));
  return request.count;
}

// ---------------------------------------------------------------------------
// Bind group layouts, pipeline layouts, pipelines, bind groups

static WGPUBindGroupLayoutEntry g_bgl_entries[64];
static size_t g_bgl_count;

// A zeroed entry marks every binding kind BindingNotUsed; the caller sets one.
static WGPUBindGroupLayoutEntry *bgl_entry(uint32_t binding, uint32_t visibility) {
  if (g_bgl_count >= sizeof g_bgl_entries / sizeof g_bgl_entries[0]) return NULL;
  WGPUBindGroupLayoutEntry *entry = &g_bgl_entries[g_bgl_count++];
  memset(entry, 0, sizeof *entry);
  entry->binding = binding;
  entry->visibility = (WGPUShaderStage)visibility;
  return entry;
}

// type: WGPUBufferBindingType (2 uniform, 3 storage, 4 read-only-storage).
void chg_bgl_buffer(uint32_t binding, uint32_t visibility, uint32_t type, uint8_t has_dynamic_offset,
                    double min_binding_size) {
  WGPUBindGroupLayoutEntry *entry = bgl_entry(binding, visibility);
  if (!entry) return;
  entry->buffer.type = (WGPUBufferBindingType)type;
  entry->buffer.hasDynamicOffset = has_dynamic_offset ? 1 : 0;
  entry->buffer.minBindingSize = (uint64_t)min_binding_size;
}

// type: WGPUSamplerBindingType (2 filtering, 3 non-filtering, 4 comparison).
void chg_bgl_sampler(uint32_t binding, uint32_t visibility, uint32_t type) {
  WGPUBindGroupLayoutEntry *entry = bgl_entry(binding, visibility);
  if (!entry) return;
  entry->sampler.type = (WGPUSamplerBindingType)type;
}

// sample_type: WGPUTextureSampleType (2 float, 3 unfilterable-float, 4 depth,
// 5 sint, 6 uint); view_dimension: WGPUTextureViewDimension.
void chg_bgl_texture(uint32_t binding, uint32_t visibility, uint32_t sample_type, uint32_t view_dimension,
                     uint8_t multisampled) {
  WGPUBindGroupLayoutEntry *entry = bgl_entry(binding, visibility);
  if (!entry) return;
  entry->texture.sampleType = (WGPUTextureSampleType)sample_type;
  entry->texture.viewDimension = (WGPUTextureViewDimension)view_dimension;
  entry->texture.multisampled = multisampled ? 1 : 0;
}

// access: WGPUStorageTextureAccess (2 write-only, 3 read-only, 4 read-write).
void chg_bgl_storage_texture(uint32_t binding, uint32_t visibility, uint32_t access, uint32_t format,
                             uint32_t view_dimension) {
  WGPUBindGroupLayoutEntry *entry = bgl_entry(binding, visibility);
  if (!entry) return;
  entry->storageTexture.access = (WGPUStorageTextureAccess)access;
  entry->storageTexture.format = (WGPUTextureFormat)format;
  entry->storageTexture.viewDimension = (WGPUTextureViewDimension)view_dimension;
}

double chg_device_create_bind_group_layout(double device, const uint8_t *label, size_t label_len) {
  WGPUBindGroupLayoutDescriptor desc = WGPU_BIND_GROUP_LAYOUT_DESCRIPTOR_INIT;
  desc.label = sv(label, label_len);
  desc.entryCount = g_bgl_count;
  desc.entries = g_bgl_entries;
  WGPUBindGroupLayout layout = wgpuDeviceCreateBindGroupLayout(P(WGPUDevice, device), &desc);
  g_bgl_count = 0;
  return H(layout);
}

static WGPUBindGroupLayout g_pl_layouts[8];
static size_t g_pl_count;

void chg_pipeline_layout_push(double bind_group_layout) {
  if (g_pl_count < sizeof g_pl_layouts / sizeof g_pl_layouts[0]) {
    g_pl_layouts[g_pl_count++] = P(WGPUBindGroupLayout, bind_group_layout);
  }
}

double chg_device_create_pipeline_layout(double device, const uint8_t *label, size_t label_len) {
  WGPUPipelineLayoutDescriptor desc = WGPU_PIPELINE_LAYOUT_DESCRIPTOR_INIT;
  desc.label = sv(label, label_len);
  desc.bindGroupLayoutCount = g_pl_count;
  desc.bindGroupLayouts = g_pl_layouts;
  WGPUPipelineLayout layout = wgpuDeviceCreatePipelineLayout(P(WGPUDevice, device), &desc);
  g_pl_count = 0;
  return H(layout);
}

static WGPUConstantEntry g_constants[64];
static char g_constant_keys[64][128];
static size_t g_constant_count;

void chg_constant_push(const uint8_t *key, size_t key_len, double value) {
  if (g_constant_count >= sizeof g_constants / sizeof g_constants[0]) return;
  if (key_len >= sizeof g_constant_keys[0]) key_len = sizeof g_constant_keys[0] - 1;
  char *copy = g_constant_keys[g_constant_count];
  memcpy(copy, key, key_len);
  copy[key_len] = 0;
  WGPUConstantEntry entry = WGPU_CONSTANT_ENTRY_INIT;
  entry.key = sv((const uint8_t *)copy, key_len);
  entry.value = value;
  g_constants[g_constant_count++] = entry;
}

typedef struct PipelineResult {
  WGPUComputePipeline pipeline;
} PipelineResult;

static void on_compute_pipeline(WGPUCreatePipelineAsyncStatus status, WGPUComputePipeline pipeline,
                                WGPUStringView message, void *u1, void *u2) {
  (void)u2;
  PipelineResult *result = u1;
  if (status == WGPUCreatePipelineAsyncStatus_Success) {
    result->pipeline = pipeline;
  } else {
    set_last_error(status == WGPUCreatePipelineAsyncStatus_ValidationError ? "validation: " : "internal: ",
                   message);
  }
}

// layout 0 selects layout: "auto". Consumes chg_constant_push. With
// report_failure, creation goes through the async entry point so a failure
// returns 0 with the message in chg_last_error instead of producing an
// uncaptured error and an invalid pipeline.
double chg_device_create_compute_pipeline(double device, double layout, double module, const uint8_t *entry,
                                          size_t entry_len, const uint8_t *label, size_t label_len,
                                          uint8_t report_failure) {
  g_last_error[0] = 0;
  WGPUComputePipelineDescriptor desc = WGPU_COMPUTE_PIPELINE_DESCRIPTOR_INIT;
  desc.label = sv(label, label_len);
  desc.layout = P(WGPUPipelineLayout, layout);
  desc.compute.module = P(WGPUShaderModule, module);
  // A null view ({NULL, WGPU_STRLEN}) selects the module's single entry point.
  WGPUStringView no_entry = {NULL, WGPU_STRLEN};
  desc.compute.entryPoint = entry_len > 0 ? sv(entry, entry_len) : no_entry;
  desc.compute.constantCount = g_constant_count;
  desc.compute.constants = g_constants;
  WGPUComputePipeline pipeline = NULL;
  if (report_failure) {
    PipelineResult result = {NULL};
    WGPUCreateComputePipelineAsyncCallbackInfo info = WGPU_CREATE_COMPUTE_PIPELINE_ASYNC_CALLBACK_INFO_INIT;
    info.mode = WGPUCallbackMode_WaitAnyOnly;
    info.callback = on_compute_pipeline;
    info.userdata1 = &result;
    wait_future(wgpuDeviceCreateComputePipelineAsync(P(WGPUDevice, device), &desc, info));
    pipeline = result.pipeline;
  } else {
    pipeline = wgpuDeviceCreateComputePipeline(P(WGPUDevice, device), &desc);
  }
  g_constant_count = 0;
  return H(pipeline);
}

double chg_compute_pipeline_get_bind_group_layout(double pipeline, uint32_t index) {
  return H(wgpuComputePipelineGetBindGroupLayout(P(WGPUComputePipeline, pipeline), index));
}

static WGPUBindGroupEntry g_bg_entries[64];
static size_t g_bg_count;

// size < 0 binds the rest of the buffer (WGPU_WHOLE_SIZE).
void chg_bind_group_buffer(uint32_t binding, double buffer, double offset, double size) {
  if (g_bg_count >= sizeof g_bg_entries / sizeof g_bg_entries[0]) return;
  WGPUBindGroupEntry entry = WGPU_BIND_GROUP_ENTRY_INIT;
  entry.binding = binding;
  entry.buffer = P(WGPUBuffer, buffer);
  entry.offset = (uint64_t)offset;
  entry.size = size < 0 ? WGPU_WHOLE_SIZE : (uint64_t)size;
  g_bg_entries[g_bg_count++] = entry;
}

void chg_bind_group_sampler(uint32_t binding, double sampler) {
  if (g_bg_count >= sizeof g_bg_entries / sizeof g_bg_entries[0]) return;
  WGPUBindGroupEntry entry = WGPU_BIND_GROUP_ENTRY_INIT;
  entry.binding = binding;
  entry.sampler = P(WGPUSampler, sampler);
  g_bg_entries[g_bg_count++] = entry;
}

void chg_bind_group_texture_view(uint32_t binding, double texture_view) {
  if (g_bg_count >= sizeof g_bg_entries / sizeof g_bg_entries[0]) return;
  WGPUBindGroupEntry entry = WGPU_BIND_GROUP_ENTRY_INIT;
  entry.binding = binding;
  entry.textureView = P(WGPUTextureView, texture_view);
  g_bg_entries[g_bg_count++] = entry;
}

double chg_device_create_bind_group(double device, double layout, const uint8_t *label, size_t label_len) {
  WGPUBindGroupDescriptor desc = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
  desc.label = sv(label, label_len);
  desc.layout = P(WGPUBindGroupLayout, layout);
  desc.entryCount = g_bg_count;
  desc.entries = g_bg_entries;
  WGPUBindGroup group = wgpuDeviceCreateBindGroup(P(WGPUDevice, device), &desc);
  g_bg_count = 0;
  return H(group);
}

// ---------------------------------------------------------------------------
// Query sets

// type: WGPUQueryType (1 occlusion, 2 timestamp).
double chg_device_create_query_set(double device, uint32_t type, uint32_t count, const uint8_t *label,
                                   size_t label_len) {
  WGPUQuerySetDescriptor desc = WGPU_QUERY_SET_DESCRIPTOR_INIT;
  desc.label = sv(label, label_len);
  desc.type = (WGPUQueryType)type;
  desc.count = count;
  return H(wgpuDeviceCreateQuerySet(P(WGPUDevice, device), &desc));
}

void chg_query_set_destroy(double query_set) { wgpuQuerySetDestroy(P(WGPUQuerySet, query_set)); }

// ---------------------------------------------------------------------------
// Command encoding

double chg_device_create_command_encoder(double device, const uint8_t *label, size_t label_len) {
  WGPUCommandEncoderDescriptor desc = WGPU_COMMAND_ENCODER_DESCRIPTOR_INIT;
  desc.label = sv(label, label_len);
  return H(wgpuDeviceCreateCommandEncoder(P(WGPUDevice, device), &desc));
}

// query_set 0 records no timestamps; indices use WGPU_QUERY_SET_INDEX_UNDEFINED
// (0xFFFFFFFF) for an omitted write.
double chg_encoder_begin_compute_pass(double encoder, const uint8_t *label, size_t label_len, double query_set,
                                      uint32_t begin_index, uint32_t end_index) {
  WGPUComputePassDescriptor desc = WGPU_COMPUTE_PASS_DESCRIPTOR_INIT;
  desc.label = sv(label, label_len);
  WGPUPassTimestampWrites writes = WGPU_PASS_TIMESTAMP_WRITES_INIT;
  if (query_set != 0) {
    writes.querySet = P(WGPUQuerySet, query_set);
    writes.beginningOfPassWriteIndex = begin_index;
    writes.endOfPassWriteIndex = end_index;
    desc.timestampWrites = &writes;
  }
  return H(wgpuCommandEncoderBeginComputePass(P(WGPUCommandEncoder, encoder), &desc));
}

void chg_encoder_copy_buffer_to_buffer(double encoder, double source, double source_offset, double destination,
                                       double destination_offset, double size) {
  wgpuCommandEncoderCopyBufferToBuffer(P(WGPUCommandEncoder, encoder), P(WGPUBuffer, source),
                                       (uint64_t)source_offset, P(WGPUBuffer, destination),
                                       (uint64_t)destination_offset, (uint64_t)size);
}

// Buffer slot 0 to texture slot 1 over the staged extent.
void chg_encoder_copy_buffer_to_texture(double encoder) {
  wgpuCommandEncoderCopyBufferToTexture(P(WGPUCommandEncoder, encoder), &g_copy_buffer[0], &g_copy_texture[1],
                                        &g_copy_extent);
}

// Texture slot 0 to buffer slot 1 over the staged extent.
void chg_encoder_copy_texture_to_buffer(double encoder) {
  wgpuCommandEncoderCopyTextureToBuffer(P(WGPUCommandEncoder, encoder), &g_copy_texture[0], &g_copy_buffer[1],
                                        &g_copy_extent);
}

// Texture slot 0 to texture slot 1 over the staged extent.
void chg_encoder_copy_texture_to_texture(double encoder) {
  wgpuCommandEncoderCopyTextureToTexture(P(WGPUCommandEncoder, encoder), &g_copy_texture[0], &g_copy_texture[1],
                                         &g_copy_extent);
}

// size < 0 clears to the end of the buffer.
void chg_encoder_clear_buffer(double encoder, double buffer, double offset, double size) {
  wgpuCommandEncoderClearBuffer(P(WGPUCommandEncoder, encoder), P(WGPUBuffer, buffer), (uint64_t)offset,
                                size < 0 ? WGPU_WHOLE_SIZE : (uint64_t)size);
}

void chg_encoder_resolve_query_set(double encoder, double query_set, uint32_t first, uint32_t count,
                                   double destination, double destination_offset) {
  wgpuCommandEncoderResolveQuerySet(P(WGPUCommandEncoder, encoder), P(WGPUQuerySet, query_set), first, count,
                                    P(WGPUBuffer, destination), (uint64_t)destination_offset);
}

// Finishes and releases the encoder; returns the command buffer.
double chg_encoder_finish(double encoder, const uint8_t *label, size_t label_len) {
  WGPUCommandBufferDescriptor desc = WGPU_COMMAND_BUFFER_DESCRIPTOR_INIT;
  desc.label = sv(label, label_len);
  WGPUCommandBuffer buffer = wgpuCommandEncoderFinish(P(WGPUCommandEncoder, encoder), &desc);
  wgpuCommandEncoderRelease(P(WGPUCommandEncoder, encoder));
  return H(buffer);
}

void chg_pass_set_pipeline(double pass, double pipeline) {
  wgpuComputePassEncoderSetPipeline(P(WGPUComputePassEncoder, pass), P(WGPUComputePipeline, pipeline));
}

static uint32_t g_offsets[16];
static size_t g_offset_count;

void chg_dynamic_offset_push(uint32_t offset) {
  if (g_offset_count < sizeof g_offsets / sizeof g_offsets[0]) g_offsets[g_offset_count++] = offset;
}

// Consumes chg_dynamic_offset_push.
void chg_pass_set_bind_group(double pass, uint32_t index, double group) {
  wgpuComputePassEncoderSetBindGroup(P(WGPUComputePassEncoder, pass), index, P(WGPUBindGroup, group),
                                     g_offset_count, g_offsets);
  g_offset_count = 0;
}

void chg_pass_dispatch(double pass, uint32_t x, uint32_t y, uint32_t z) {
  wgpuComputePassEncoderDispatchWorkgroups(P(WGPUComputePassEncoder, pass), x, y, z);
}

void chg_pass_dispatch_indirect(double pass, double buffer, double offset) {
  wgpuComputePassEncoderDispatchWorkgroupsIndirect(P(WGPUComputePassEncoder, pass), P(WGPUBuffer, buffer),
                                                   (uint64_t)offset);
}

// Ends and releases the pass.
void chg_pass_end(double pass) {
  wgpuComputePassEncoderEnd(P(WGPUComputePassEncoder, pass));
  wgpuComputePassEncoderRelease(P(WGPUComputePassEncoder, pass));
}

// ---------------------------------------------------------------------------
// Decoded images (image.c). Handles are ChgImage pointers.

// Decodes PNG, JPEG or WebP into RGBA8. Returns 0 with the reason in
// chg_last_error when the bytes are not a supported, valid image.
double chg_image_decode(const uint8_t *data, size_t len) {
  g_last_error[0] = 0;
  const char *error = "image: decoding failed";
  ChgImage *image = chg_image_decode_rgba(data, len, &error);
  if (!image) snprintf(g_last_error, sizeof g_last_error, "%s", error);
  return H(image);
}

uint32_t chg_image_width(double image) { return P(const ChgImage *, image)->width; }

uint32_t chg_image_height(double image) { return P(const ChgImage *, image)->height; }

// Copies the RGBA8 pixels out through cb.
void chg_image_read(double image_handle, chg_bytes_cb cb, void *ctx) {
  const ChgImage *image = P(const ChgImage *, image_handle);
  cb(image->rgba, (size_t)image->width * image->height * 4, ctx);
}

void chg_image_free(double image) { chg_image_destroy(P(ChgImage *, image)); }

// ---------------------------------------------------------------------------
// Release. kind: 0 adapter, 1 device, 2 queue, 3 buffer, 4 shader module,
// 5 bind group layout, 6 pipeline layout, 7 compute pipeline, 8 bind group,
// 9 query set, 10 command encoder, 11 command buffer, 12 texture,
// 13 texture view, 14 sampler.

void chg_release(int32_t kind, double handle) {
  if (handle == 0) return;
  switch (kind) {
    case 0: wgpuAdapterRelease(P(WGPUAdapter, handle)); break;
    case 1: wgpuDeviceRelease(P(WGPUDevice, handle)); break;
    case 2: wgpuQueueRelease(P(WGPUQueue, handle)); break;
    case 3: wgpuBufferRelease(P(WGPUBuffer, handle)); break;
    case 4: wgpuShaderModuleRelease(P(WGPUShaderModule, handle)); break;
    case 5: wgpuBindGroupLayoutRelease(P(WGPUBindGroupLayout, handle)); break;
    case 6: wgpuPipelineLayoutRelease(P(WGPUPipelineLayout, handle)); break;
    case 7: wgpuComputePipelineRelease(P(WGPUComputePipeline, handle)); break;
    case 8: wgpuBindGroupRelease(P(WGPUBindGroup, handle)); break;
    case 9: wgpuQuerySetRelease(P(WGPUQuerySet, handle)); break;
    case 10: wgpuCommandEncoderRelease(P(WGPUCommandEncoder, handle)); break;
    case 11: wgpuCommandBufferRelease(P(WGPUCommandBuffer, handle)); break;
    case 12: wgpuTextureRelease(P(WGPUTexture, handle)); break;
    case 13: wgpuTextureViewRelease(P(WGPUTextureView, handle)); break;
    case 14: wgpuSamplerRelease(P(WGPUSampler, handle)); break;
  }
}
