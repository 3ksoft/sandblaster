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
const WGSL = "src/physics/wgsl";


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
	schemaContent +
	`\n${codecPlugin.getFileHeader?.() ?? ""}\n${codecPlugin.generate(gpuIR)}`;
save(path.join(PHYSICS, "Codec.ts"), codecContent);

const wgslPlugin = wgsl({ fieldNaming: "original" });
const wgslSchema =  wgslPlugin.generate(gpuIR) as string
save(path.join(WGSL, 'structs.wgsl'), wgslSchema)


console.log("✨ Schema build complete.");
