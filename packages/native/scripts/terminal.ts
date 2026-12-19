import { scope, wgsl } from "@schema-pop/schema";
import { Sandblaster } from "../../../src";
import { runtimeRecordModule, toRuntimeArtifact } from "../../../src/runtime/project";
import { nativeModule } from "./project";

const maxWidth = 320;
const maxHeight = 180;
const tile = 8;
const engine = Sandblaster.create(scope({
  ...wgsl.import(),
  Viewport: { width: "u32", height: "u32", time: "f32", aspect: "f32" },
}));
const viewport = engine.buffer(engine.type("Viewport"), { label: "viewport" });
const pixels = engine.buffer(engine.type("u32"), { label: "pixels", count: maxWidth * maxHeight });

engine.compute({
  label: "draw",
  includes: [await Bun.file(import.meta.dir + "/../../../example/sandblaster.wgsl").text()],
  resources: { viewport: { resource: viewport, buffer: { type: "uniform" } }, pixels },
  compute: {
    params: engine.type({ id: "global_invocation_id" }),
    workgroupSize: [tile, tile, 1],
    code: /* wgsl */ `
if (id.x >= viewport.width || id.y >= viewport.height) { return; }
let size = vec2f(f32(viewport.width), f32(viewport.height));
let uv = (vec2f(id.xy) + 0.5) / size;
var rgb: vec3f;
if (viewport.height < 46u && viewport.width >= 98u) {
    // Keep at least one sample per lettering pixel in a short IDE panel.
    let scale = min(size / vec2f(104.0, 20.0), vec2f(1.0));
    let p = (uv - 0.5) * size / scale;
    rgb = sandScene(p, viewport.time, true);
} else {
    rgb = sandblasterSplash(uv, viewport.aspect, viewport.time);
}
// Little-endian output bytes are B, G, R, A. The terminal reads 0xRRGGBB.
pixels[id.y * viewport.width + id.x] = pack4x8unorm(vec4f(rgb.bgr, 1.0));
`,
  },
});

const linked = engine.serialize(engine.link());
const output = import.meta.dir + "/../build/terminal-artifact.ts";
await Bun.write(output, nativeModule(toRuntimeArtifact(linked), output)
  + runtimeRecordModule(linked, ["Viewport"])
  + `\nexport const maxWidth = ${maxWidth};\nexport const maxHeight = ${maxHeight};\nexport const tile = ${tile};\n`);
