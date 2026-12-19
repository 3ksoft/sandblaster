/**
 * Runtime artifact: the part of a linked Sandblaster artifact that executing
 * compute programs needs, with every layout decision already made.
 *
 * `toRuntimeArtifact()` projects a full artifact onto this shape at build
 * time and `runtimeArtifactModule()` prints it as a typed TypeScript module.
 * Everything here is a plain record of numbers, strings and arrays, so the
 * runtime can be compiled ahead of time (scriptc) as well as run in browsers:
 * no layout plans, no JSON parsing, no ArkType.
 */
export type RuntimeBufferBindingType = "uniform" | "storage" | "read-only-storage";

export interface RuntimeBufferBindingLayout {
	readonly type: RuntimeBufferBindingType;
	readonly hasDynamicOffset: boolean;
	readonly minBindingSize: number;
}

export interface RuntimeBinding {
	readonly name: string;
	readonly resourceId: number;
	readonly group: number;
	readonly binding: number;
	readonly visibility: number;
	readonly buffer: RuntimeBufferBindingLayout;
	/** Default binding window into the resource; size -1 binds to the end. */
	readonly offset: number;
	readonly size: number;
	/** Declared WGSL type of the binding, "" when the linker recorded none. */
	readonly wgslType: string;
}

export interface RuntimeConstant {
	readonly key: string;
	readonly value: number;
}

export interface RuntimeProgram {
	readonly id: number;
	readonly label: string;
	readonly source: string;
	readonly entryPoint: string;
	readonly workgroupSize: readonly [number, number, number];
	/** Bind group indices in use, ascending. */
	readonly groups: readonly number[];
	readonly bindings: readonly RuntimeBinding[];
	readonly pipelineLabel: string;
	readonly constants: readonly RuntimeConstant[];
}

export interface RuntimeBufferArtifact {
	readonly resourceId: number;
	/** "" when the buffer was declared without a label. */
	readonly label: string;
	readonly typeName: string;
	readonly count: number;
	/** Bytes per record: the plan's padded size, at least 4, 4-aligned. */
	readonly physicalStride: number;
}

export interface RuntimeArtifact {
	readonly format: "sandblaster-runtime";
	readonly version: 1;
	readonly buffers: readonly RuntimeBufferArtifact[];
	readonly programs: readonly RuntimeProgram[];
}
