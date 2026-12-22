// Host independent half of the renderer: instance data, draws and shaders.
export { encode, type Draw, type EncodedFrame } from "./encode.js";
export { packFonts, type FontSource, type PackedFonts } from "./fonts.js";
export { rectShader, textShader } from "./shaders.generated.js";
