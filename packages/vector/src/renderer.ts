import { Sandometer } from "../../../src/sandometer";
import { GPU_BUFFER_USAGE as GPUBufferUsage, GPU_TEXTURE_USAGE } from "../../../src/gpu";
import type { FontInfo } from "./font";
import type { Layer } from "./svg";
import code from "./slug.wgsl?raw";

export interface Shape extends Layer {
	x: number;
	y: number;
}

export async function createRenderer(canvas: HTMLCanvasElement, info: Pick<FontInfo, "curveFloats" | "bandCount">, binary: ArrayBuffer, capacity = 1) {
	const adapter = await navigator.gpu?.requestAdapter();
	const ctx = canvas.getContext("webgpu") as unknown as GPUCanvasContext | null;
	if (!adapter || !ctx) throw new Error("WebGPU unavailable");
	const device = await adapter.requestDevice({
		requiredFeatures: adapter.features.has("timestamp-query") ? ["timestamp-query"] : [],
	});
	const meter = Sandometer.create(device, { capacity });
	const format = navigator.gpu.getPreferredCanvasFormat();
	ctx.configure({ device, format, alphaMode: "premultiplied" });
	const module = device.createShaderModule({ code });
	const blend: GPUBlendComponent = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
	const pipeline = await device.createRenderPipelineAsync({
		layout: "auto",
		vertex: { module, entryPoint: "vertex" },
		fragment: { module, entryPoint: "fragment", targets: [{ format, blend: { color: blend, alpha: blend } }] },
	});
	function storage(bytes: ArrayBuffer) {
		const buffer = device.createBuffer({ size: bytes.byteLength, usage: GPUBufferUsage.STORAGE, mappedAtCreation: true });
		new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(bytes));
		buffer.unmap();
		return buffer;
	}
	const split = info.curveFloats * 4;
	const curves = storage(binary.slice(0, split));
	const bands = storage(binary.slice(split));
	const view = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
	let instances: GPUBuffer | undefined;
	let paints: GPUBuffer | undefined;
	let group: GPUBindGroup;
	let count = 0;
	let pending = false;
	function updateView(width: number, height: number, scale: number, angle: number, scaleY = scale, optical = false) {
		const params = new Float32Array([width, height, scale, 0, Math.cos(angle), Math.sin(angle), scaleY, Number(optical)]);
		new Uint32Array(params.buffer)[3] = info.bandCount;
		device.queue.writeBuffer(view, 0, params);
	}
	function encode(pass: GPURenderPassEncoder) {
		pass.setPipeline(pipeline);
		pass.setBindGroup(0, group);
		pass.draw(6, count);
		pass.end();
	}
	return {
		timed: !!meter,
		adapter: [adapter.info.vendor, adapter.info.architecture, adapter.info.description].filter(Boolean).join(" "),
		destroy() {
			meter?.destroy();
			ctx.unconfigure();
			device.destroy();
		},
		setShapes(shapes: Shape[]) {
			const visible = shapes.filter(shape => shape.bounds.length);
			count = visible.length;
			const data = new Float32Array(Math.max(1, count) * 8);
			const ints = new Uint32Array(data.buffer);
			const gradients = [0];
			visible.forEach(({ bounds, x, y, base, color, evenOdd, gradient }, i) => {
				data.set([...bounds, x, y], i * 8);
				ints[i * 8 + 6] = base | (evenOdd ? 0x80000000 : 0) | (gradient ? 0x40000000 : 0);
				ints[i * 8 + 7] = gradient ? gradients.length : color;
				if (gradient) gradients.push(...gradient.rows, gradient.stops.length / 5, ...gradient.stops);
			});
			instances?.destroy();
			paints?.destroy();
			paints = storage(new Float32Array(gradients).buffer);
			instances = storage(data.buffer);
			group = device.createBindGroup({
				layout: pipeline.getBindGroupLayout(0),
				entries: [curves, bands, instances, view, paints].map((buffer, binding) => ({ binding, resource: { buffer } })),
			});
		},
		async measure(width: number, height: number, scale: number, batches: number) {
			if (!meter || pending) throw new Error("GPU timestamps unavailable or busy");
			const target = device.createTexture({
				size: [width,height], format, usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT,
			});
			const attachment = target.createView();
			updateView(width,height,scale,0);
			const samples: number[] = [];
			pending = true;
			try {
				// Batch 0 warms the pipeline and buffers. Each timestamp pair
				// encloses one load/draw/store pass, after an untimed clear.
				for (let batch = 0; batch <= batches; batch++) {
					const encoder = device.createCommandEncoder();
					meter.beginFrame();
					for (let i = 0; i < capacity; i++) {
						encoder.beginRenderPass({ colorAttachments: [{
							view: attachment, loadOp: "clear", clearValue: [0,0,0,0], storeOp: "store",
						}] }).end();
						const desc: GPURenderPassDescriptor = { colorAttachments: [{
							view: attachment, loadOp: "load", storeOp: "store",
						}] };
						encode(encoder.beginRenderPass(meter._decorate(desc,"render")));
					}
					meter.resolve(encoder);
					device.queue.submit([encoder.finish()]);
					const report = await meter.read({ keepEqualTimestamps: true });
					if (report.skipped || report.passes.length !== capacity) {
						throw new Error(`Invalid GPU timestamps in batch ${batch}: ${report.passes.length}/${capacity} valid, ${report.skipped} skipped`);
					}
					if (batch > 0) samples.push(...report.passes.map(pass => pass.durationNs));
				}
				return samples;
			} finally {
				target.destroy();
				pending = false;
			}
		},
		draw(scale: number, angle: number, onTime?: (ns: number) => void, options?: { scaleY: number; optical: boolean }) {
			updateView(canvas.width, canvas.height, scale, angle, options?.scaleY, options?.optical);
			const encoder = device.createCommandEncoder();
			const desc: GPURenderPassDescriptor = { colorAttachments: [{
				view: ctx.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store",
				clearValue: [0,0,0,0],
			}] };
			const probe = pending || !onTime ? null : meter;
			probe?.beginFrame();
			encode(encoder.beginRenderPass(probe?._decorate(desc, "render") ?? desc));
			probe?.resolve(encoder);
			device.queue.submit([encoder.finish()]);
			if (probe) {
				pending = true;
				probe.read().then(report => onTime?.(report.gpuNs)).finally(() => { pending = false; });
			}
		},
	};
}
