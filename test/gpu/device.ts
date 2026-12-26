import { create, globals } from "webgpu";

Object.assign(globalThis, globals);

// Collecting this object takes the native instance away from a live device and crashes the process.
// A module constant is not enough: the bundler drops an unused export, then V8 may collect it.
const gpu = create([]);
Object.assign(globalThis, { dawnInstance: gpu });

const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
if (!adapter) throw new Error("Dawn returned no adapter; is libvulkan on LD_LIBRARY_PATH? Use `bun run test:gpu`.");
export const device: GPUDevice = await adapter.requestDevice();

// Validation errors don't throw: Dawn drops the command buffer and nothing runs.
const errors: string[] = [];
device.addEventListener("uncapturederror", (event) => {
	errors.push((event as GPUUncapturedErrorEvent).error.message);
});

/** Throws the validation errors reported since the last call. */
export async function checkGpuErrors(): Promise<void> {
	await device.queue.onSubmittedWorkDone();
	const seen = errors.splice(0);
	if (seen.length > 0) throw new Error(`WebGPU: ${seen.join("\n")}`);
}
