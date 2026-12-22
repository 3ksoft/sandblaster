import { dlopen } from "bun:ffi";

const library = dlopen(import.meta.dir + "/../build/window.so", {
	window_open: { returns: "bool" },
	window_close: { returns: "void" },
	window_event: { args: ["ptr", "i32"], returns: "i32" },
	window_text: { returns: "cstring" },
	window_typing: { args: ["ptr"], returns: "void" },
	window_copy: { args: ["ptr"], returns: "void" },
	window_paste: { returns: "void" },
	window_cursor: { args: ["bool"], returns: "void" },
	window_resize: { args: ["i32", "i32"], returns: "bool" },
	window_buffer: { args: ["u32", "bool"], returns: "i32" },
	window_write: { args: ["u32", "ptr", "u32"], returns: "bool" },
	window_pipeline: { args: ["ptr", "u32"], returns: "i32" },
	window_begin: { args: ["ptr", "f32"], returns: "i32" },
	window_draw: { args: ["u32", "ptr", "u32", "u32", "u32"], returns: "bool" },
	window_present: { args: ["ptr"], returns: "bool" },
});
export const host = library.symbols;

export function pipeline(wgsl: string) {
	const code = new TextEncoder().encode(wgsl);
	const id = host.window_pipeline(code, code.byteLength);
	if (id < 0) throw Error("Failed to compile a shader");
	return id;
}

export function write(id: number, data: Float32Array | Uint32Array) {
	if (!host.window_write(id, data, data.byteLength)) throw Error("Window buffer upload failed");
}

export function storage(data: Float32Array | Uint32Array) {
	const id = host.window_buffer(data.byteLength, false);
	write(id, data);
	return id;
}

export function draw(pipeline: number, buffers: number[], count: number, first = 0) {
	if (!host.window_draw(pipeline, new Uint32Array(buffers), buffers.length, count, first))
		throw Error("Window draw failed");
}
