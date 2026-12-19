import { gpu, SandblasterRuntime, artifact, counterLabel, programLabel } from "../build/example.ts";

const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
if (!adapter) throw new Error("No GPU adapter");
const device = await adapter.requestDevice({
  label: "Sandblaster",
  requiredLimits: { maxStorageBuffersPerShaderStage: Math.min(adapter.limits.maxStorageBuffersPerShaderStage, 16) },
});
const engine = SandblasterRuntime.fromArtifact(artifact, {
  buffers: [{ label: counterLabel, readback: true }],
});
const result = await engine.compile({ device });
console.log("Pipelines compiled:", result.ok, "/", result.total);
if (result.status !== "ok") {
  for (const p of result.programs) if (p.status === "failed") console.error(p.label, p.message);
  throw new Error("Pipeline compilation failed");
}
const counter = engine.resource(counterLabel);
const program = engine.computeProgram(programLabel);
const input = new Uint8Array(4);
new DataView(input.buffer).setUint32(0, 1234, true);
counter.writeBytes(input);
const before = await counter.readBytes();
engine.computePass(pass => pass.run(program, { workgroups: [1, 1, 1] }));
const after = await counter.readBytes();
const a = new DataView(before.buffer).getUint32(0, true);
const b = new DataView(after.buffer).getUint32(0, true);
console.log(adapter.info.device, program.label, a, b);
engine.destroy();
device.destroy();
if (a !== 1234 || b !== 0) throw new Error("Unexpected counter readback");
