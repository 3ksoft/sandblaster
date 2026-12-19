// End-to-end check of the native WebGPU binding, compiled with scriptc:
// adapter/device, buffer upload and readback, a compute pipeline with a
// dynamic-offset uniform, error scopes and shader diagnostics.
//
//   bun run test:native     (from packages/wgpu-native)
//
// Written against the global WebGPU type names only (via globals.ts), the way
// shared Sandblaster code is, so it also exercises the aliasing.
import "../src/globals.ts";
import { BufferUsage, MapMode, ShaderStage } from "../src/flags.ts";
import { gpu } from "../src/gpu.ts";

let failures = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail.length > 0 ? ` — ${detail}` : ""}`);
}

function u32Bytes(values: number[]): Uint8Array {
  const bytes = new Uint8Array(values.length * 4);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < values.length; i++) view.setUint32(i * 4, values[i]!, true);
  return bytes;
}

function f32Bytes(values: number[]): Uint8Array {
  const bytes = new Uint8Array(values.length * 4);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < values.length; i++) view.setFloat32(i * 4, values[i]!, true);
  return bytes;
}

async function readBack(device: GPUDevice, source: GPUBuffer, size: number): Promise<Uint8Array> {
  const staging = device.createBuffer({
    label: "smoke.readback",
    size,
    usage: BufferUsage.COPY_DST | BufferUsage.MAP_READ,
  });
  const encoder = device.createCommandEncoder({ label: "smoke.readback" });
  encoder.copyBufferToBuffer(source, 0, staging, 0, size);
  device.queue.submit([encoder.finish()]);
  await staging.mapAsync(MapMode.READ, 0, size);
  // The portable read: in browsers getMappedRange() is an ArrayBuffer, here a
  // Uint8Array copy; both are copied out before unmap.
  const bytes = new Uint8Array(staging.getMappedRange(0, size)).slice();
  staging.unmap();
  staging.destroy();
  return bytes;
}

const SHADER = /* wgsl */ `
struct Params { scale: f32, bias: f32, count: u32, _pad: u32 }
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> input: array<f32>;
@group(0) @binding(2) var<storage, read_write> output: array<f32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let i = id.x;
  if (i >= params.count) { return; }
  output[i] = input[i] * params.scale + params.bias;
}
`;

const started = Date.now();
const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
if (adapter === null) throw new Error("no WebGPU adapter");
console.log(`adapter: ${adapter.info.device} (${adapter.info.description}), backend ${adapter.info.backendType}`);
check("adapter limits", adapter.limits.maxComputeWorkgroupsPerDimension >= 65535);

const device = await adapter.requestDevice({
  label: "smoke",
  requiredFeatures: adapter.features.has("timestamp-query") ? ["timestamp-query"] : [],
  requiredLimits: { maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize },
});
check("device features", device.features.has("timestamp-query") === adapter.features.has("timestamp-query"));
check(
  "device limits",
  device.limits.maxStorageBufferBindingSize === adapter.limits.maxStorageBufferBindingSize,
  `${device.limits.maxStorageBufferBindingSize}`,
);

// 1. writeBuffer -> copy -> map/read round trip.
const roundTrip = device.createBuffer({
  label: "smoke.roundtrip",
  size: 16,
  usage: BufferUsage.COPY_DST | BufferUsage.COPY_SRC,
});
device.queue.writeBuffer(roundTrip, 0, u32Bytes([1, 2, 3, 0xdeadbeef]));
const back = await readBack(device, roundTrip, 16);
const backView = new DataView(back.buffer, back.byteOffset, back.byteLength);
check(
  "buffer round trip",
  backView.getUint32(0, true) === 1 && backView.getUint32(12, true) === 0xdeadbeef,
  `${backView.getUint32(0, true)} ${backView.getUint32(12, true)}`,
);

// 2. Compute: output = input * scale + bias, two dispatches selecting their
// uniform record through a dynamic offset.
const count = 1000;
const alignment = device.limits.minUniformBufferOffsetAlignment;
const module = device.createShaderModule({ label: "smoke.affine", code: SHADER });
const info = await module.getCompilationInfo();
check("shader compiles", info.messages.length === 0, `${info.messages.length} messages`);

const layout = device.createBindGroupLayout({
  label: "smoke.layout",
  entries: [
    { binding: 0, visibility: ShaderStage.COMPUTE, buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: 16 } },
    { binding: 1, visibility: ShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
    { binding: 2, visibility: ShaderStage.COMPUTE, buffer: { type: "storage" } },
  ],
});
const pipeline = await device.createComputePipelineAsync({
  label: "smoke.affine",
  layout: device.createPipelineLayout({ label: "smoke.pipeline-layout", bindGroupLayouts: [layout] }),
  compute: { module, entryPoint: "main" },
});

const params = device.createBuffer({
  label: "smoke.params",
  size: alignment * 2,
  usage: BufferUsage.UNIFORM | BufferUsage.COPY_DST,
});
const paramBytes = new Uint8Array(alignment * 2);
const paramView = new DataView(paramBytes.buffer, paramBytes.byteOffset, paramBytes.byteLength);
paramView.setFloat32(0, 2, true);
paramView.setFloat32(4, 1, true);
paramView.setUint32(8, count, true);
paramView.setFloat32(alignment, -1, true);
paramView.setFloat32(alignment + 4, 0.5, true);
paramView.setUint32(alignment + 8, count, true);
device.queue.writeBuffer(params, 0, paramBytes);

const inputValues: number[] = [];
for (let i = 0; i < count; i++) inputValues.push(i * 0.25);
const input = device.createBuffer({ label: "smoke.input", size: count * 4, usage: BufferUsage.STORAGE | BufferUsage.COPY_DST });
device.queue.writeBuffer(input, 0, f32Bytes(inputValues));
const outputs: GPUBuffer[] = [];
for (let i = 0; i < 2; i++) {
  outputs.push(device.createBuffer({
    label: `smoke.output${i}`,
    size: count * 4,
    usage: BufferUsage.STORAGE | BufferUsage.COPY_SRC,
  }));
}

const encoder = device.createCommandEncoder({ label: "smoke.compute" });
const pass = encoder.beginComputePass({ label: "smoke.compute" });
pass.setPipeline(pipeline);
for (let i = 0; i < 2; i++) {
  const group = device.createBindGroup({
    label: `smoke.group${i}`,
    layout,
    entries: [
      { binding: 0, resource: { buffer: params, size: 16 } },
      { binding: 1, resource: { buffer: input } },
      { binding: 2, resource: { buffer: outputs[i]! } },
    ],
  });
  pass.setBindGroup(0, group, [i * alignment]);
  pass.dispatchWorkgroups(Math.ceil(count / 64));
}
pass.end();
device.queue.submit([encoder.finish()]);
await device.queue.onSubmittedWorkDone();

const scales = [2, -1];
const biases = [1, 0.5];
for (let o = 0; o < 2; o++) {
  const bytes = await readBack(device, outputs[o]!, count * 4);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let worst = 0;
  for (let i = 0; i < count; i++) {
    const expected = inputValues[i]! * scales[o]! + biases[o]!;
    worst = Math.max(worst, Math.abs(view.getFloat32(i * 4, true) - expected));
  }
  check(`compute dispatch ${o} (dynamic offset ${o * alignment})`, worst < 1e-5, `max error ${worst}`);
}

// 3. Validation errors surface through error scopes, not as crashes.
device.pushErrorScope("validation");
device.createBuffer({ label: "smoke.invalid", size: 4, usage: BufferUsage.MAP_READ | BufferUsage.MAP_WRITE });
const scoped = await device.popErrorScope();
check("error scope captures validation", scoped !== null && scoped.type === "validation", scoped?.message ?? "no error");

// 4. Shader diagnostics come back through getCompilationInfo, and a broken
// pipeline rejects createComputePipelineAsync.
device.pushErrorScope("validation");
const broken = device.createShaderModule({ label: "smoke.broken", code: "@compute @workgroup_size(1) fn main() { let x: u32 = 1.5; }" });
await device.popErrorScope();
const brokenInfo = await broken.getCompilationInfo();
const firstMessage = brokenInfo.messages[0];
check(
  "compilation info reports errors",
  firstMessage !== undefined && firstMessage.type === "error" && firstMessage.lineNum === 1,
  firstMessage === undefined ? "none" : `${firstMessage.lineNum}:${firstMessage.linePos} ${firstMessage.message}`,
);
let rejected = "";
try {
  await device.createComputePipelineAsync({ label: "smoke.broken", layout: "auto", compute: { module: broken } });
} catch (error) {
  rejected = error instanceof Error ? error.message : "non-Error rejection";
}
check("broken pipeline rejects", rejected.length > 0, rejected.split("\n")[0] ?? "");

// 5. Timestamp queries, when the adapter has them.
if (device.features.has("timestamp-query")) {
  const querySet = device.createQuerySet({ label: "smoke.timestamps", type: "timestamp", count: 2 });
  const resolve = device.createBuffer({ label: "smoke.resolve", size: 16, usage: BufferUsage.QUERY_RESOLVE | BufferUsage.COPY_SRC });
  const timed = device.createCommandEncoder({ label: "smoke.timed" });
  const timedPass = timed.beginComputePass({
    label: "smoke.timed",
    timestampWrites: { querySet, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 },
  });
  timedPass.setPipeline(pipeline);
  const group = device.createBindGroup({
    layout,
    entries: [
      { binding: 0, resource: { buffer: params, size: 16 } },
      { binding: 1, resource: { buffer: input } },
      { binding: 2, resource: { buffer: outputs[0]! } },
    ],
  });
  timedPass.setBindGroup(0, group, [0]);
  timedPass.dispatchWorkgroups(Math.ceil(count / 64));
  timedPass.end();
  timed.resolveQuerySet(querySet, 0, 2, resolve, 0);
  device.queue.submit([timed.finish()]);
  const stamps = await readBack(device, resolve, 16);
  const stampView = new DataView(stamps.buffer, stamps.byteOffset, stamps.byteLength);
  // Nanosecond timestamps as two u32 halves; the low halves suffice for a
  // sub-second pass.
  const elapsed = stampView.getUint32(8, true) - stampView.getUint32(0, true);
  check("timestamp query", stampView.getUint32(8, true) !== 0 || stampView.getUint32(12, true) !== 0, `pass ~${elapsed} ns`);
  querySet.destroy();
  resolve.destroy();
}

device.destroy();
console.log(`${failures === 0 ? "all checks passed" : `${failures} check(s) failed`} · ${Date.now() - started} ms`);
if (failures > 0) throw new Error(`${failures} native WebGPU check(s) failed`);
