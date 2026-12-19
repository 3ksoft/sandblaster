import { scope, wgsl } from "@schema-pop/schema";
import { Sandblaster, type SandblasterArtifact } from "../../../src";
import { toRuntimeArtifact } from "../../../src/runtime/project";
import { nativeModule } from "./project";

// Use a real linked artifact by default. A game can supply its own equivalent pass.
const cloud = process.env.CLOUD_ARTIFACT;
function example() {
  const engine = Sandblaster.create(scope({ ...wgsl.import() }));
  const counter = engine.buffer(engine.type("u32"), { label: "counter" });
  engine.compute({
    label: "clear",
    resources: { counter },
    compute: { workgroupSize: 1, code: "counter = 0u;" },
  });
  return engine.serialize(engine.link());
}

const linked: SandblasterArtifact = cloud ? await Bun.file(cloud).json() : JSON.parse(example());
const programs = linked.programs.filter(p => p.kind === "compute"
  && p.manifest.bindings.every(b => (b.kind ?? "buffer") === "buffer"));
const artifact = toRuntimeArtifact(linked, { programs: programs.map(p => p.label) });
const output = import.meta.dir + "/../build/example.ts";
const source = nativeModule(artifact, output);
await Bun.write(output,
  source + `export const counterLabel = "${cloud ? "inactive-particle-counter" : "counter"}";\n`
    + `export const programLabel = "${cloud ? "clearInactiveParticleCounter" : "clear"}";\n`);
