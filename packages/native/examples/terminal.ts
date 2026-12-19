import { drawShader, matchesShortcut, runApp, type Frame } from "tui";
import {
  artifact, gpu, maxHeight, maxWidth, SandblasterRuntime, serializeViewport, SIZEOF_Viewport, tile,
} from "../build/terminal-artifact.ts";

const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
if (!adapter) throw new Error("No Vulkan adapter. Check the GPU driver and libvulkan.so.1 on LD_LIBRARY_PATH.");
const device = await adapter.requestDevice({ label: "Sandblaster terminal" });
const engine = SandblasterRuntime.fromArtifact(artifact, {
  buffers: [{ label: "pixels", readback: true }],
});

try {
  const compiled = await engine.compile({ device });
  if (compiled.status !== "ok") {
    throw new Error(compiled.programs[0]?.message ?? "Could not compile the terminal shader");
  }
  const draw = engine.computeProgram("draw");
  const pixels = engine.resource("pixels");
  const viewport = engine.resource("viewport");
  const parameters = new Uint8Array(SIZEOF_Viewport);
  const parameterView = new DataView(parameters.buffer);

  let time = 0;
  let paused = false;
  let pending = Promise.resolve();
  let rendering = false;
  let picture: { width: number; height: number; aspect: number; colors: DataView } | null = null;
  let failure: unknown;
  let quit = () => {};

  async function render(width: number, height: number, aspect: number, time: number): Promise<void> {
    serializeViewport({ width, height, time, aspect }, parameterView, 0);
    viewport.writeBytes(parameters);
    engine.computePass(pass => pass.run(draw, {
      workgroups: [Math.ceil(width / tile), Math.ceil(height / tile), 1],
    }));
    const bytes = await pixels.readBytes(0, width * height * 4);
    picture = { width, height, aspect, colors: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) };
  }

  function view(frame: Frame): void {
    const stage = frame.rect;
    if (stage.columns > 0 && stage.rows > 0) {
      if (!paused) time += frame.delta / 1000;
      const width = Math.min(stage.columns, maxWidth);
      const height = Math.min(stage.rows * 2, maxHeight);
      const cell = frame.cellSize;
      const cellAspect = cell && cell.height > 0 ? cell.width / cell.height : 0.5;
      const aspect = stage.columns / stage.rows * cellAspect;
      const image = picture;
      const matchesSize = image?.width === width && image.height === height && image.aspect === aspect;
      if (!rendering && (!paused || !matchesSize)) {
        rendering = true;
        pending = render(width, height, aspect, time).then(
          () => { rendering = false; },
          (error: unknown) => { failure = error; quit(); },
        );
      }
      if (matchesSize && image) {
        drawShader(frame, stage, (x, y) => {
          const column = Math.floor(x * width / stage.columns);
          const row = Math.floor(y * height / (stage.rows * 2));
          return image.colors.getUint32((row * width + column) * 4, true) & 0xffffff;
        });
      }
    }
  }

  const app = runApp({
    fps: 30,
    view,
    keys: (key) => {
      if (matchesShortcut(key, "q")) {
        quit();
        return true;
      }
      if (matchesShortcut(key, "space")) {
        paused = !paused;
        return true;
      }
      return false;
    },
  });
  quit = () => app.stop();
  process.exitCode = await app.done();
  await pending;
  if (failure !== undefined) throw failure;
} finally {
  engine.destroy();
  device.destroy();
}
