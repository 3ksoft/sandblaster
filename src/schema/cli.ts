import fs from "node:fs";
import path from "node:path";
import { fromModule, SchemaAnalyzer } from "@schema-pop/core";
import { md, tsCodec, tsExports, wgsl } from "@schema-pop/exporter";
import { gpu } from "./gpu";

const save = (filePath: string, content: string) => {
	const dir = path.dirname(filePath);
	if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(filePath, content);
};

const PHYSICS = "src/physics";
const SCHEMA = "src/schema";

console.log("🚀 Building schema...");

const analyzer = new SchemaAnalyzer();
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
save(path.join(PHYSICS, "wgsl/structs.wgsl"), wgslPlugin.generate(gpuIR));

save(path.join(SCHEMA, "gpu.md"), md({}).generate(gpuIR));

console.log("✨ Schema build complete.");
