// End-to-end check of textures in the native WebGPU binding, compiled with
// scriptc: writeTexture and texel copies, compute through sampled, sampler and
// storage texture bindings (explicit and "auto" layouts), array layer views,
// and PNG, JPEG and WebP decoding into textures.
//
//   bun run test:native
//
// Written against the global WebGPU type names (via globals.ts), like
// compute-smoke.ts.
import "../src/globals.ts";
import { BufferUsage, MapMode, ShaderStage, TextureUsage } from "../src/flags.ts";
import { decodeImage, gpu } from "../src/gpu.ts";
import {
  BLOCK_LEFT,
  BLOCK_RIGHT,
  JPEG_16X8,
  patternPixel,
  PNG_4X4,
  WEBP_LOSSLESS_4X4,
  WEBP_LOSSY_16X8,
} from "./images.ts";

let failures = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail.length > 0 ? ` — ${detail}` : ""}`);
}

/** "" when equal, otherwise where the first byte differs. */
function diff(actual: Uint8Array, expected: Uint8Array): string {
  if (actual.length !== expected.length) return `length ${actual.length}, expected ${expected.length}`;
  for (let i = 0; i < actual.length; i++) {
    if (actual[i] !== expected[i]) return `byte ${i} is ${actual[i]}, expected ${expected[i]}`;
  }
  return "";
}

/** The 4x4 test pattern as tightly packed RGBA8. */
function patternBytes(): Uint8Array {
  const bytes = new Uint8Array(4 * 4 * 4);
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      const pixel = patternPixel(x, y);
      for (let c = 0; c < 4; c++) bytes[(y * 4 + x) * 4 + c] = pixel[c]!;
    }
  }
  return bytes;
}

/** Largest channel difference between pixel (x, y) of a tight RGBA8 image and an expected pixel. */
function pixelError(bytes: Uint8Array, width: number, x: number, y: number, expected: number[]): number {
  let worst = 0;
  for (let c = 0; c < 4; c++) worst = Math.max(worst, Math.abs(bytes[(y * width + x) * 4 + c]! - expected[c]!));
  return worst;
}

/** Copies one layer of a texture out with 256-byte aligned rows and returns the tight rows. */
async function readTexture(
  device: GPUDevice,
  texture: GPUTexture,
  width: number,
  height: number,
  bytesPerPixel: number,
  layer: number,
): Promise<Uint8Array> {
  const row = width * bytesPerPixel;
  const padded = Math.ceil(row / 256) * 256;
  const staging = device.createBuffer({
    label: "texture.readback",
    size: padded * height,
    usage: BufferUsage.COPY_DST | BufferUsage.MAP_READ,
  });
  const encoder = device.createCommandEncoder({ label: "texture.readback" });
  encoder.copyTextureToBuffer({ texture, origin: [0, 0, layer] }, { buffer: staging, bytesPerRow: padded }, [width, height]);
  device.queue.submit([encoder.finish()]);
  await staging.mapAsync(MapMode.READ, 0, padded * height);
  const mapped = new Uint8Array(staging.getMappedRange(0, padded * height));
  const tight = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    for (let i = 0; i < row; i++) tight[y * row + i] = mapped[y * padded + i]!;
  }
  staging.unmap();
  staging.destroy();
  return tight;
}

function rgbaTexture(device: GPUDevice, label: string, width: number, height: number, usage: number): GPUTexture {
  return device.createTexture({ label, size: [width, height], format: "rgba8unorm", usage });
}

const started = Date.now();
const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
if (adapter === null) throw new Error("no WebGPU adapter");
const device = await adapter.requestDevice({ label: "texture-smoke" });
const pattern = patternBytes();
const COPY = TextureUsage.COPY_SRC | TextureUsage.COPY_DST;

// 1. writeTexture, including a sub-region at an origin, and copyTextureToBuffer.
const written = rgbaTexture(device, "written", 4, 4, COPY);
check("texture fields", written.width === 4 && written.height === 4 && written.depthOrArrayLayers === 1
  && written.format === "rgba8unorm" && written.dimension === "2d" && written.mipLevelCount === 1);
device.queue.writeTexture({ texture: written }, pattern, { bytesPerRow: 16 }, [4, 4]);
device.queue.writeTexture({ texture: written, origin: { x: 1, y: 2 } }, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), {}, {
  width: 2,
  height: 1,
});
const writtenExpected = pattern.slice();
for (let i = 0; i < 8; i++) writtenExpected[(2 * 4 + 1) * 4 + i] = i + 1;
const writtenBack = await readTexture(device, written, 4, 4, 4, 0);
const writtenDiff = diff(writtenBack, writtenExpected);
check("writeTexture round trip", writtenDiff === "", writtenDiff);

// 2. copyBufferToTexture with padded rows, then copyTextureToTexture.
const upload = device.createBuffer({ label: "upload", size: 256 * 4, usage: BufferUsage.COPY_SRC | BufferUsage.COPY_DST });
const padded = new Uint8Array(256 * 4);
for (let y = 0; y < 4; y++) for (let i = 0; i < 16; i++) padded[y * 256 + i] = pattern[y * 16 + i]!;
device.queue.writeBuffer(upload, 0, padded);
const viaBuffer = rgbaTexture(device, "via-buffer", 4, 4, COPY);
const copied = rgbaTexture(device, "copied", 4, 4, COPY);
const copyEncoder = device.createCommandEncoder({ label: "copies" });
copyEncoder.copyBufferToTexture({ buffer: upload, bytesPerRow: 256 }, { texture: viaBuffer }, [4, 4]);
copyEncoder.copyTextureToTexture({ texture: viaBuffer }, { texture: copied }, [4, 4]);
device.queue.submit([copyEncoder.finish()]);
const copiedDiff = diff(await readTexture(device, copied, 4, 4, 4, 0), pattern);
check("copyBufferToTexture + copyTextureToTexture", copiedDiff === "", copiedDiff);

// 3. Compute with an explicit layout: textureLoad and a nearest sampler read
// the pattern, a write-only storage texture receives inverted color.
const INVERT = /* wgsl */ `
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var nearest: sampler;
@group(0) @binding(2) var inverted: texture_storage_2d<rgba8unorm, write>;

@compute @workgroup_size(4, 4)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let texel = vec2<i32>(id.xy);
  let loaded = textureLoad(source, texel, 0);
  let sampled = textureSampleLevel(source, nearest, (vec2<f32>(id.xy) + 0.5) / 4.0, 0.0);
  textureStore(inverted, texel, vec4<f32>(vec3<f32>(1.0) - loaded.rgb, sampled.a));
}
`;
let rejectedLayout = "";
try {
  device.createBindGroupLayout({ entries: [{ binding: 0, visibility: ShaderStage.COMPUTE }] });
} catch (error) {
  rejectedLayout = error instanceof Error ? error.message : "non-Error";
}
check("layout entry without a binding kind throws", rejectedLayout.length > 0, rejectedLayout);
const invertLayout = device.createBindGroupLayout({
  label: "invert",
  entries: [
    { binding: 0, visibility: ShaderStage.COMPUTE, texture: { sampleType: "float" } },
    { binding: 1, visibility: ShaderStage.COMPUTE, sampler: { type: "non-filtering" } },
    { binding: 2, visibility: ShaderStage.COMPUTE, storageTexture: { access: "write-only", format: "rgba8unorm" } },
  ],
});
const invertModule = device.createShaderModule({ label: "invert", code: INVERT });
const invertInfo = await invertModule.getCompilationInfo();
check("invert shader compiles", invertInfo.messages.length === 0, invertInfo.messages[0]?.message ?? "");
const invertPipeline = await device.createComputePipelineAsync({
  label: "invert",
  layout: device.createPipelineLayout({ bindGroupLayouts: [invertLayout] }),
  compute: { module: invertModule },
});
const inverted = rgbaTexture(device, "inverted", 4, 4, TextureUsage.STORAGE_BINDING | TextureUsage.COPY_SRC);
const sampled = rgbaTexture(device, "sampled", 4, 4, TextureUsage.TEXTURE_BINDING | TextureUsage.COPY_DST);
device.queue.writeTexture({ texture: sampled }, pattern, { bytesPerRow: 16 }, [4, 4]);
const sampler = device.createSampler({ label: "nearest" });
const invertGroup = device.createBindGroup({
  label: "invert",
  layout: invertLayout,
  entries: [
    { binding: 0, resource: sampled.createView() },
    { binding: 1, resource: sampler },
    { binding: 2, resource: inverted.createView() },
  ],
});
const invertEncoder = device.createCommandEncoder({ label: "invert" });
const invertPass = invertEncoder.beginComputePass({ label: "invert" });
invertPass.setPipeline(invertPipeline);
invertPass.setBindGroup(0, invertGroup);
invertPass.dispatchWorkgroups(1);
invertPass.end();
device.queue.submit([invertEncoder.finish()]);
const invertedExpected = pattern.slice();
for (let i = 0; i < invertedExpected.length; i++) if (i % 4 !== 3) invertedExpected[i] = 255 - pattern[i]!;
const invertedDiff = diff(await readTexture(device, inverted, 4, 4, 4, 0), invertedExpected);
check("compute: sampled texture + sampler -> storage texture", invertedDiff === "", invertedDiff);
check("createView() caches equal descriptors", sampled.createView() === sampled.createView()
  && sampled.createView({ label: "other" }) !== sampled.createView());

// 4. layout: "auto", a texture bound directly (its default view) and an
// r32float read-write storage texture doubled in place.
const DOUBLE = /* wgsl */ `
@group(0) @binding(0) var values: texture_storage_2d<r32float, read_write>;
@group(0) @binding(1) var offsets: texture_2d<f32>;

@compute @workgroup_size(2, 2)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let texel = vec2<i32>(id.xy);
  let value = textureLoad(values, texel).r * 2.0 + textureLoad(offsets, texel, 0).r;
  textureStore(values, texel, vec4<f32>(value, 0.0, 0.0, 1.0));
}
`;
const floats = new Uint8Array(16);
const floatView = new DataView(floats.buffer, floats.byteOffset, floats.byteLength);
for (let i = 0; i < 4; i++) floatView.setFloat32(i * 4, 1.5 + i, true);
const values = device.createTexture({
  label: "values",
  size: { width: 2, height: 2 },
  format: "r32float",
  usage: TextureUsage.STORAGE_BINDING | COPY,
});
device.queue.writeTexture({ texture: values }, floats, { bytesPerRow: 8, rowsPerImage: 2 }, [2, 2, 1]);
const offsets = device.createTexture({
  label: "offsets",
  size: [2, 2],
  format: "r8unorm",
  usage: TextureUsage.TEXTURE_BINDING | TextureUsage.COPY_DST,
});
device.queue.writeTexture({ texture: offsets }, new Uint8Array([255, 0, 0, 255]), { bytesPerRow: 2 }, [2, 2]);
const doublePipeline = device.createComputePipeline({
  label: "double",
  layout: "auto",
  compute: { module: device.createShaderModule({ label: "double", code: DOUBLE }), entryPoint: "main" },
});
const doubleGroup = device.createBindGroup({
  layout: doublePipeline.getBindGroupLayout(0),
  entries: [
    { binding: 0, resource: values },
    { binding: 1, resource: offsets },
  ],
});
const doubleEncoder = device.createCommandEncoder();
const doublePass = doubleEncoder.beginComputePass();
doublePass.setPipeline(doublePipeline);
doublePass.setBindGroup(0, doubleGroup);
doublePass.dispatchWorkgroups(1);
doublePass.end();
device.queue.submit([doubleEncoder.finish()]);
const doubled = await readTexture(device, values, 2, 2, 4, 0);
const doubledView = new DataView(doubled.buffer, doubled.byteOffset, doubled.byteLength);
const doubledValues: number[] = [];
for (let i = 0; i < 4; i++) doubledValues.push(doubledView.getFloat32(i * 4, true));
check(
  "compute: auto layout, read-write r32float storage texture",
  doubledValues[0] === 4 && doubledValues[1] === 5 && doubledValues[2] === 7 && doubledValues[3] === 10,
  doubledValues.join(" "),
);

// 5. A view of one array layer.
const layers = device.createTexture({
  label: "layers",
  size: [4, 4, 2],
  format: "rgba8unorm",
  usage: TextureUsage.TEXTURE_BINDING | COPY,
});
device.queue.writeTexture({ texture: layers, origin: [0, 0, 1] }, pattern, { bytesPerRow: 16 }, [4, 4]);
const LAYER = /* wgsl */ `
@group(0) @binding(0) var layer: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> red: array<u32, 16>;

@compute @workgroup_size(4, 4)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  red[id.y * 4u + id.x] = u32(round(textureLoad(layer, vec2<i32>(id.xy), 0).r * 255.0));
}
`;
const layerPipeline = device.createComputePipeline({
  label: "layer",
  layout: "auto",
  compute: { module: device.createShaderModule({ label: "layer", code: LAYER }) },
});
const red = device.createBuffer({ label: "red", size: 64, usage: BufferUsage.STORAGE | BufferUsage.COPY_SRC });
const layerGroup = device.createBindGroup({
  layout: layerPipeline.getBindGroupLayout(0),
  entries: [
    { binding: 0, resource: layers.createView({ dimension: "2d", baseArrayLayer: 1, arrayLayerCount: 1 }) },
    { binding: 1, resource: { buffer: red } },
  ],
});
const redStaging = device.createBuffer({ label: "red.readback", size: 64, usage: BufferUsage.COPY_DST | BufferUsage.MAP_READ });
const layerEncoder = device.createCommandEncoder();
const layerPass = layerEncoder.beginComputePass();
layerPass.setPipeline(layerPipeline);
layerPass.setBindGroup(0, layerGroup);
layerPass.dispatchWorkgroups(1);
layerPass.end();
layerEncoder.copyBufferToBuffer(red, 0, redStaging, 0, 64);
device.queue.submit([layerEncoder.finish()]);
await redStaging.mapAsync(MapMode.READ, 0, 64);
const redBytes = new Uint8Array(redStaging.getMappedRange(0, 64)).slice();
redStaging.unmap();
const redView = new DataView(redBytes.buffer, redBytes.byteOffset, redBytes.byteLength);
let layerMismatch = "";
for (let i = 0; i < 16 && layerMismatch === ""; i++) {
  const expected = pattern[i * 4]!;
  if (redView.getUint32(i * 4, true) !== expected) layerMismatch = `texel ${i} is ${redView.getUint32(i * 4, true)}, expected ${expected}`;
}
check("2d view of array layer 1", layerMismatch === "", layerMismatch);

// 6. Image decoding and copyExternalImageToTexture.
const lossless = [
  { name: "PNG", bytes: PNG_4X4 },
  { name: "WebP lossless", bytes: WEBP_LOSSLESS_4X4 },
];
for (const entry of lossless) {
  const image = decodeImage(entry.bytes);
  const pixelsDiff = diff(image.pixels(), pattern);
  check(`decode ${entry.name}`, image.width === 4 && image.height === 4 && pixelsDiff === "", `${image.width}x${image.height} ${pixelsDiff}`);
  const target = rgbaTexture(device, entry.name, 4, 4, COPY | TextureUsage.TEXTURE_BINDING);
  device.queue.copyExternalImageToTexture({ source: image }, { texture: target }, [4, 4]);
  const uploadDiff = diff(await readTexture(device, target, 4, 4, 4, 0), pattern);
  check(`copyExternalImageToTexture ${entry.name}`, uploadDiff === "", uploadDiff);
  image.close();
}

const lossy = [
  { name: "WebP lossy", bytes: WEBP_LOSSY_16X8 },
  { name: "JPEG", bytes: JPEG_16X8 },
];
for (const entry of lossy) {
  const image = decodeImage(entry.bytes);
  const target = device.createTexture({
    label: entry.name,
    size: [image.width, image.height],
    format: "rgba8unorm-srgb",
    usage: COPY,
  });
  device.queue.copyExternalImageToTexture({ source: image }, { texture: target }, [image.width, image.height]);
  const back = await readTexture(device, target, 16, 8, 4, 0);
  const error = Math.max(pixelError(back, 16, 3, 4, BLOCK_LEFT), pixelError(back, 16, 12, 4, BLOCK_RIGHT));
  check(`decode + upload ${entry.name}`, image.width === 16 && image.height === 8 && error <= 6, `${image.width}x${image.height}, max error ${error}`);
  image.close();
}

// flipY, a source origin with a partial copy, and premultiplied alpha.
const png = decodeImage(PNG_4X4);
const flipped = rgbaTexture(device, "flipped", 4, 4, COPY);
device.queue.copyExternalImageToTexture({ source: png, flipY: true }, { texture: flipped }, [4, 4]);
const flippedBack = await readTexture(device, flipped, 4, 4, 4, 0);
check("copyExternalImageToTexture flipY", pixelError(flippedBack, 4, 1, 0, patternPixel(1, 3)) === 0
  && pixelError(flippedBack, 4, 2, 3, patternPixel(2, 0)) === 0);
const corner = rgbaTexture(device, "corner", 4, 4, COPY);
device.queue.copyExternalImageToTexture({ source: png, origin: [1, 2] }, { texture: corner, origin: [2, 0] }, [2, 2]);
const cornerBack = await readTexture(device, corner, 4, 4, 4, 0);
check("copyExternalImageToTexture origins", pixelError(cornerBack, 4, 2, 0, patternPixel(1, 2)) === 0
  && pixelError(cornerBack, 4, 3, 1, patternPixel(2, 3)) === 0);
const premultiplied = rgbaTexture(device, "premultiplied", 4, 4, COPY);
device.queue.copyExternalImageToTexture({ source: png }, { texture: premultiplied, premultipliedAlpha: true }, [4, 4]);
const premultipliedBack = await readTexture(device, premultiplied, 4, 4, 4, 0);
const straight = patternPixel(3, 3);
const alpha = straight[3]!;
const premultipliedPixel = [
  Math.round((straight[0]! * alpha) / 255),
  Math.round((straight[1]! * alpha) / 255),
  Math.round((straight[2]! * alpha) / 255),
  alpha,
];
check("copyExternalImageToTexture premultipliedAlpha", pixelError(premultipliedBack, 4, 3, 3, premultipliedPixel) <= 1);

function throws(run: () => void): string {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : "non-Error";
  }
  return "";
}

const badBytes = throws(() => {
  decodeImage(new Uint8Array([1, 2, 3, 4]));
});
check("decodeImage rejects unknown bytes", badBytes.length > 0, badBytes);
const outside = throws(() => {
  device.queue.copyExternalImageToTexture({ source: png, origin: [3, 0] }, { texture: corner }, [2, 2]);
});
check("copyExternalImageToTexture rejects a region outside the image", outside.length > 0, outside);
const floatTarget = device.createTexture({ size: [4, 4], format: "rgba16float", usage: COPY });
const wrongFormat = throws(() => {
  device.queue.copyExternalImageToTexture({ source: png }, { texture: floatTarget }, [4, 4]);
});
check("copyExternalImageToTexture rejects other formats", wrongFormat.length > 0, wrongFormat);
png.close();
const closed = throws(() => {
  device.queue.copyExternalImageToTexture({ source: png }, { texture: corner }, [4, 4]);
});
check("a closed image bitmap throws", closed.length > 0, closed);

// 7. A destroyed texture is a validation error, not a crash.
const doomed = rgbaTexture(device, "doomed", 4, 4, COPY);
doomed.destroy();
device.pushErrorScope("validation");
const doomedEncoder = device.createCommandEncoder();
doomedEncoder.copyTextureToTexture({ texture: doomed }, { texture: corner }, [4, 4]);
device.queue.submit([doomedEncoder.finish()]);
const destroyedError = await device.popErrorScope();
check("destroyed texture in a submit is a validation error", destroyedError !== null && destroyedError.type === "validation",
  destroyedError?.message.split("\n")[0] ?? "no error");

device.destroy();
console.log(`${failures === 0 ? "all checks passed" : `${failures} check(s) failed`} · ${Date.now() - started} ms`);
if (failures > 0) throw new Error(`${failures} native texture check(s) failed`);
