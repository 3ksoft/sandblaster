import "./wgsl.d.ts";
import structs from "./structs.wgsl?raw";
import sdf from "./sdf.wgsl?raw";
import interop from "./interop.wgsl?raw";
import helpers from './helpers.wgsl?raw';
import xpbd from './xpbd.wgsl?raw';
import mpm from './mpm.wgsl?raw';
import coupling from './coupling.wgsl?raw';

export const shaderCode = structs + sdf + interop + helpers + xpbd + mpm + coupling;