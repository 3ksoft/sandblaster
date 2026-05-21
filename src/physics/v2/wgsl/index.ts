import "../../wgsl/wgsl.d.ts";
import structs from "./structs.wgsl?raw";
import bindings from "./bindings.wgsl?raw";
import helpers from "./helpers.wgsl?raw";
import sdf from "./sdf.wgsl?raw";
import interop from "./interop.wgsl?raw";
import xpbd from "./xpbd.wgsl?raw";
import mpm from "./mpm.wgsl?raw";
import coupling from "./coupling.wgsl?raw";

// Order: auto-generated structs and bindings first, then the manual `helpers.wgsl`
// (utility fns + MPM_FP_SCALE), then the compute passes. WGSL allows forward
// references inside a module, but this order matches the read flow top-to-bottom.
export const shaderCode =
    structs + bindings + helpers + sdf + interop + xpbd + mpm + coupling;
