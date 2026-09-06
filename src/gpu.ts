/** Numeric fallbacks keep pure unit tests usable outside a WebGPU runtime. */
export const GPU_BUFFER_USAGE =
	(globalThis as any).GPUBufferUsage ?? {
		MAP_READ: 0x0001,
		MAP_WRITE: 0x0002,
		COPY_SRC: 0x0004,
		COPY_DST: 0x0008,
		INDEX: 0x0010,
		VERTEX: 0x0020,
		UNIFORM: 0x0040,
		STORAGE: 0x0080,
		INDIRECT: 0x0100,
		QUERY_RESOLVE: 0x0200,
	};

export const GPU_SHADER_STAGE =
	(globalThis as any).GPUShaderStage ?? {
		VERTEX: 0x1,
		FRAGMENT: 0x2,
		COMPUTE: 0x4,
	};

export const GPU_TEXTURE_USAGE =
	(globalThis as any).GPUTextureUsage ?? {
		COPY_SRC: 0x01,
		COPY_DST: 0x02,
		TEXTURE_BINDING: 0x04,
		STORAGE_BINDING: 0x08,
		RENDER_ATTACHMENT: 0x10,
	};

export const GPU_MAP_MODE =
	(globalThis as any).GPUMapMode ?? {
		READ: 0x1,
		WRITE: 0x2,
	};

export function alignTo(value: number, alignment: number): number {
	return Math.ceil(value / alignment) * alignment;
}
