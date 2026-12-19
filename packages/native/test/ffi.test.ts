// native/chg.c and the FFI table in scripts/gen-ffi.ts are kept in sync by
// hand; a mismatch corrupts arguments at runtime. This checks every exported
// chg_* signature against the table. No GPU or build needed.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { functions, type Param } from "../scripts/gen-ffi.ts";

const source = readFileSync(resolve(import.meta.dir, "../native/chg.c"), "utf8");

const RETURNS: Record<string, string> = { double: "f64", int32_t: "i32", uint32_t: "u32", void: "void" };

/** C parameters as manifest-like kinds: f64, i32, u32, bool, data (string or bytes), cb:<n params>. */
function cParams(list: string, callbacks: Map<string, string[]>): string[] {
  const parts = list.split(",").map((p) => p.trim()).filter((p) => p.length > 0 && p !== "void");
  const kinds: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (/^const uint8_t \*/.test(part) && parts[i + 1]?.startsWith("size_t ")) {
      kinds.push("data");
      i++;
    } else if (/^chg_\w+_cb /.test(part) && parts[i + 1]?.startsWith("void *")) {
      kinds.push(`cb(${callbacks.get(part.split(" ")[0]!)!.join(",")})`);
      i++;
    } else if (part.startsWith("double ")) kinds.push("f64");
    else if (part.startsWith("int32_t ")) kinds.push("i32");
    else if (part.startsWith("uint32_t ")) kinds.push("u32");
    else if (part.startsWith("uint8_t ")) kinds.push("bool");
    else kinds.push(`unknown(${part})`);
  }
  return kinds;
}

function tableParams(params: Param[]): string[] {
  return params.map(([, type]) => {
    if (typeof type !== "string") {
      return `cb(${type.params.map(([, v]) => (v === "string" || v === "bytes" ? "data" : v)).join(",")})`;
    }
    return type === "string" || type === "bytes" ? "data" : type;
  });
}

const callbacks = new Map<string, string[]>();
for (const match of source.matchAll(/typedef void \(\*(chg_\w+_cb)\)\(([^)]*)\);/g)) {
  // The trailing void *ctx is not a callback parameter.
  callbacks.set(match[1]!, cParams(match[2]!, new Map()).slice(0, -1));
}

const exported = new Map<string, { returns: string; params: string[] }>();
for (const match of source.matchAll(/^(double|int32_t|uint32_t|void) (chg_\w+)\(([^)]*)\)\s*\{/gm)) {
  exported.set(match[2]!, { returns: RETURNS[match[1]!]!, params: cParams(match[3]!.replace(/\s+/g, " "), callbacks) });
}

test("every table entry matches an exported chg.c function", () => {
  for (const fn of functions) {
    const c = exported.get(fn.symbol);
    expect(c, fn.symbol).toBeDefined();
    expect({ symbol: fn.symbol, returns: c!.returns, params: c!.params }).toEqual({
      symbol: fn.symbol,
      returns: fn.returns,
      params: tableParams(fn.params),
    });
  }
});

test("every exported chg.c function is in the table", () => {
  const symbols = new Set(functions.map((fn) => fn.symbol));
  expect([...exported.keys()].filter((symbol) => !symbols.has(symbol))).toEqual([]);
});
