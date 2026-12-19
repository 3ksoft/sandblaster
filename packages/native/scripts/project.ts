#!/usr/bin/env bun
import { realpathSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { runtimeArtifactModule, toRuntimeArtifact } from "../../../src/runtime/project";
import type { RuntimeArtifact } from "../../../src/runtime/types";

// scriptc handles local TypeScript sources statically. Resolve bun link here
// so the compiled graph never crosses a node_modules or dist boundary.
export function nativeModule(artifact: RuntimeArtifact, output: string): string {
  const root = realpathSync(resolve(import.meta.dir, ".."));
  function source(file: string) {
    const path = relative(dirname(resolve(output)), resolve(root, file));
    return path.startsWith(".") ? path : "./" + path;
  }
  const gpu = JSON.stringify(source("src/gpu.ts"));
  const runtime = JSON.stringify(source("../../src/runtime/engine.ts"));
  return runtimeArtifactModule(artifact, "artifact", source("../../src/runtime/types.ts"),
    `import ${JSON.stringify(source("src/globals.ts"))};\n`
    + `export { gpu } from ${gpu};\n`
    + `export { SandblasterRuntime } from ${runtime};\n`);
}

if (import.meta.main) {
  const [input, output, ...programs] = process.argv.slice(2);
  if (!input || !output || !output.endsWith(".ts") || resolve(input) === resolve(output)) {
    throw new Error("Usage: sandblaster-native <artifact.json> <output.ts> [program ...]");
  }
  const artifact = toRuntimeArtifact(await Bun.file(input).text(), programs.length ? { programs } : undefined);
  await Bun.write(output, nativeModule(artifact, output));
  console.log(`${output}: ${artifact.programs.length} compute programs, ${artifact.buffers.length} buffers`);
}
