import fs from "node:fs";
import path from "node:path";
import { fromModule, SchemaAnalyzer } from "@schema-pop/core";
import { md, tsCodec, tsExports, wgsl } from "@schema-pop/exporter";
import { gpu } from "./gpu";
import { gpu_unified } from "./gpu_unified";

const save = (filePath: string, content: string) => {
	const dir = path.dirname(filePath);
	if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(filePath, content);
};

const PHYSICS = "src/physics";
const SCHEMA = "src/schema";

console.log("🚀 Building schema standard...");
const analyzer = new SchemaAnalyzer();

// 1. Build standard active schema
const gpuIR = analyzer.analyze(fromModule(gpu), {
	schemaName: "gpu",
	layout: "std430",
	autoLayout: true,
});

const schemaContent =
	`import { $ } from "../schema/gpu";\n\n` +
	tsExports({}).generate(gpuIR);
save(path.join(PHYSICS, "Schema.ts"), schemaContent);

const codecPlugin = tsCodec({ importPath: "./Schema" });
const codecContent =
	`${codecPlugin.getFileHeader?.() ?? ""}\n${codecPlugin.generate(gpuIR)}`;
save(path.join(PHYSICS, "Codec.ts"), codecContent);

const wgslPlugin = wgsl({ fieldNaming: "original" });
save(path.join(PHYSICS, "wgsl/structs.wgsl"), (typeof wgslPlugin.generate(gpuIR) === 'string' ? wgslPlugin.generate(gpuIR) : Object.values(wgslPlugin.generate(gpuIR)).join('\n')));

save(path.join(SCHEMA, "gpu.md"), (typeof md({}).generate(gpuIR) === 'string' ? md({}).generate(gpuIR) : Object.values(md({}).generate(gpuIR)).join('\n')));

// 2. Build target unified schema (next to it, without breaking current engine)
console.log("🚀 Building target unified schema...");
const unifiedIR = analyzer.analyze(fromModule(gpu_unified), {
	schemaName: "gpu_unified",
	layout: "std430",
	autoLayout: true,
});

const schemaUnifiedContent =
	`import { $ } from "../schema/gpu_unified";\n\n` +
	tsExports({}).generate(unifiedIR);
save(path.join(PHYSICS, "Schema_Unified.ts"), schemaUnifiedContent);

const codecUnifiedPlugin = tsCodec({ importPath: "./Schema_Unified" });
const codecUnifiedContent =
	`${codecUnifiedPlugin.getFileHeader?.() ?? ""}\n${codecUnifiedPlugin.generate(unifiedIR)}`;
save(path.join(PHYSICS, "Codec_Unified.ts"), codecUnifiedContent);

save(path.join(PHYSICS, "wgsl/structs_unified.wgsl"), (typeof wgslPlugin.generate(unifiedIR) === 'string' ? wgslPlugin.generate(unifiedIR) : Object.values(wgslPlugin.generate(unifiedIR)).join('\n')));
save(path.join(SCHEMA, "gpu_unified.md"), (typeof md({}).generate(unifiedIR) === 'string' ? md({}).generate(unifiedIR) : Object.values(md({}).generate(unifiedIR)).join('\n')));

console.log("✨ Schema build complete.");
