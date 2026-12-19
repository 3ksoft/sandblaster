// Checks the string enum tables in src/enums.ts against the vendored webgpu.h.
// Skipped until the first native build has fetched Dawn into vendor/.
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as E from "../src/enums.ts";

const headerPath = resolve(import.meta.dir, "../vendor/dawn/include/dawn/webgpu.h");
const header = existsSync(headerPath) ? readFileSync(headerPath, "utf8") : "";

const normalize = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Enumerator values of one webgpu.h enum, keyed by normalized member name. */
function members(enumName: string): Map<string, number> {
  const values = new Map<string, number>();
  for (const match of header.matchAll(new RegExp(`WGPU${enumName}_(\\w+) = (0x[0-9A-Fa-f]+)`, "g"))) {
    values.set(normalize(match[1]!), Number.parseInt(match[2]!, 16));
  }
  return values;
}

function expectValues(enumName: string, names: string[], value: (name: string) => number): void {
  const table = members(enumName);
  for (const name of names) expect({ name, value: value(name) }).toEqual({ name, value: table.get(normalize(name))! });
}

test.skipIf(header === "")("texture formats", () => {
  expect(E.TEXTURE_FORMATS.length).toBe(0x65);
  expectValues("TextureFormat", E.TEXTURE_FORMATS, E.textureFormatValue);
});

test.skipIf(header === "")("texture and sampler enums", () => {
  expectValues("TextureDimension", E.TEXTURE_DIMENSIONS, (n) => E.textureDimensionValue(n as E.TextureDimension));
  expectValues("TextureViewDimension", E.TEXTURE_VIEW_DIMENSIONS, (n) => E.textureViewDimensionValue(n as E.TextureViewDimension));
  expectValues("TextureAspect", E.TEXTURE_ASPECTS, (n) => E.textureAspectValue(n as E.TextureAspect));
  expectValues("TextureSampleType", E.TEXTURE_SAMPLE_TYPES, (n) => E.textureSampleTypeValue(n as E.TextureSampleType));
  expectValues("StorageTextureAccess", E.STORAGE_TEXTURE_ACCESSES, (n) => E.storageTextureAccessValue(n as E.StorageTextureAccess));
  expectValues("SamplerBindingType", E.SAMPLER_BINDING_TYPES, (n) => E.samplerBindingTypeValue(n as E.SamplerBindingType));
  expectValues("AddressMode", E.ADDRESS_MODES, (n) => E.addressModeValue(n as E.AddressMode));
  expectValues("FilterMode", E.FILTER_MODES, (n) => E.filterModeValue(n as E.FilterMode));
  expectValues("MipmapFilterMode", E.FILTER_MODES, (n) => E.filterModeValue(n as E.FilterMode));
  expectValues("CompareFunction", E.COMPARE_FUNCTIONS, (n) => E.compareFunctionValue(n as E.CompareFunction));
});

test("defaults follow WebGPU", () => {
  expect(E.textureDimensionValue(undefined)).toBe(2); // 2d
  expect(E.textureViewDimensionValue(undefined)).toBe(0); // from the texture
  expect(E.textureAspectValue(undefined)).toBe(1); // all
  expect(E.textureSampleTypeValue(undefined)).toBe(2); // float
  expect(E.storageTextureAccessValue(undefined)).toBe(2); // write-only
  expect(E.samplerBindingTypeValue(undefined)).toBe(2); // filtering
  expect(E.addressModeValue(undefined)).toBe(1); // clamp-to-edge
  expect(E.filterModeValue(undefined)).toBe(1); // nearest
  expect(E.compareFunctionValue(undefined)).toBe(0); // none
  expect(() => E.textureFormatValue("rgba8")).toThrow(TypeError);
});
