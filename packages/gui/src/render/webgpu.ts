import type { DisplayList, DrawImage, DrawShader } from "../schema/index.js";
import { encode } from "./encode.js";
import { packFonts, type FontSource } from "./fonts.js";
import { rectShader, textShader } from "./shaders.generated.js";

// GPUBufferUsage flags, which are not global outside browsers.
const COPY_DST = 8, UNIFORM = 64, STORAGE = 128;

export interface GuiRendererOptions {
	format: GPUTextureFormat;
	fonts: readonly FontSource[];
	// Attachments of the passes the GUI is drawn into, when they have more than color.
	depthStencil?: GPUDepthStencilState;
	sampleCount?: number;
	// Draws image and shader commands. May change any state of the pass.
	surface?: (pass: GPURenderPassEncoder, command: DrawImage | DrawShader) => void;
}

export interface GuiViewport {
	// Logical size, the coordinate space of the display list.
	width: number;
	height: number;
	// The pass viewport in device pixels.
	pixelWidth: number;
	pixelHeight: number;
}

// Draws display lists into render passes owned by the caller, for example over
// a finished game frame. Output is premultiplied.
export async function createGuiRenderer(device: GPUDevice, options: GuiRendererOptions) {
	const fonts = packFonts(options.fonts);
	const blend: GPUBlendComponent = { srcFactor:"one", dstFactor:"one-minus-src-alpha" };
	function pipeline(label: string, code: string) {
		const module = device.createShaderModule({ label,code });
		return device.createRenderPipelineAsync({
			label, layout:"auto",
			vertex:{ module, entryPoint:"vertexMain" },
			fragment:{ module, entryPoint:"fragmentMain",
				targets:[{ format:options.format, blend:{ color:blend,alpha:blend } }] },
			...(options.depthStencil && { depthStencil:options.depthStencil }),
			multisample:{ count:options.sampleCount ?? 1 },
		});
	}
	const [rects,text] = await Promise.all([pipeline("gui-rect",rectShader),pipeline("gui-text",textShader)]);

	function upload(data: ArrayBuffer | ArrayBufferView<ArrayBuffer>) {
		const buffer = device.createBuffer({ size:Math.max(32,data.byteLength), usage:STORAGE | COPY_DST });
		device.queue.writeBuffer(buffer,0,data);
		return buffer;
	}
	const curves = upload(fonts.curves), bands = upload(fonts.bands), table = upload(fonts.table);
	const view = device.createBuffer({ size:16, usage:UNIFORM | COPY_DST });

	// An instance buffer that grows, with the bind group that refers to it.
	function instances(program: GPURenderPipeline, entries: (buffer: GPUBuffer) => GPUBuffer[]) {
		let buffer: GPUBuffer | undefined, group: GPUBindGroup;
		return {
			write(data: Uint32Array<ArrayBuffer>) {
				if (!buffer || buffer.size < data.byteLength) {
					buffer?.destroy();
					buffer = device.createBuffer({
						size:Math.max(4096,data.byteLength*2), usage:STORAGE | COPY_DST,
					});
					group = device.createBindGroup({
						layout:program.getBindGroupLayout(0),
						entries:entries(buffer).map((buffer,binding) => ({ binding,resource:{ buffer } })),
					});
				}
				if (data.byteLength) device.queue.writeBuffer(buffer,0,data);
			},
			group: () => group,
			destroy() { buffer?.destroy(); },
		};
	}
	// Buffers follow the binding order in shaders/link.ts.
	const shapes = instances(rects,buffer => [buffer,view]);
	const glyphs = instances(text,buffer => [curves,bands,table,buffer,view]);

	return {
		// Uploads happen before the pass is submitted, so call this once per submission.
		// Put layers into one display list instead of rendering several.
		render(pass: GPURenderPassEncoder, list: DisplayList, size: GuiViewport) {
			const frame = encode(list,fonts.slots);
			device.queue.writeBuffer(view,0,new Float32Array([size.width,size.height,size.pixelWidth,size.pixelHeight]));
			shapes.write(frame.rects);
			glyphs.write(frame.glyphs);
			for (const draw of frame.draws) {
				if (draw.kind === "surface") {
					if (!options.surface) throw new Error("No surface callback for a "+draw.command.kind+" command");
					options.surface(pass,draw.command);
					continue;
				}
				const isRect = draw.kind === "rect";
				pass.setPipeline(isRect ? rects : text);
				pass.setBindGroup(0,(isRect ? shapes : glyphs).group());
				pass.draw(6,draw.count,0,draw.first);
			}
			return frame.draws.length;
		},
		destroy() {
			for (const buffer of [curves,bands,table,view]) buffer.destroy();
			shapes.destroy();
			glyphs.destroy();
		},
	};
}
export type GuiRenderer = Awaited<ReturnType<typeof createGuiRenderer>>;
