import "./wgsl.d.ts";
import structs from "./structs_unified.wgsl?raw";
import grid from "./unified_grid.wgsl?raw";

// Generated structs first, then kernels — single source of truth for GPU layout.
export const unifiedShaderCode = structs + "\n" + grid;
