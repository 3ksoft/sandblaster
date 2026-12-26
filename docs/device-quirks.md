# Device quirks

WebGPU bugs on real devices that change what sandblaster's generated WGSL may rely on.
Each entry says what breaks, on which device, how it was reproduced and what works instead.
Add a device here only with a reproduction; a crash with no isolated cause belongs in the
consumer's notes, not here.

| device | quirk | status |
|---|---|---|
| Adreno 610, Chrome 158 (Android 13) | [storage struct member at byte offset ≥ 32 KiB is mis-addressed](#adreno-610-struct-member-offsets-above-32-kib) | avoidable with `representation: "packed"`; salina not switched yet, not measured on the device |
| Safari, iOS 18.7 | [`atomicCompareExchangeWeak` fails to compile to Metal](#safari-ios-atomiccompareexchangeweak-does-not-compile) | not worked around; [untested leads](#untested-leads) |
| Adreno 8xx, Chrome 158 | none found: struct layout probe and a full salina game pass | — |
| Adreno 630, Chrome 138 (Android 9) | [no core adapter, only `featureLevel: "compatibility"`](#adreno-630-on-android-9-compatibility-adapter-only) | unsupported |

## Adreno 610: struct member offsets above 32 KiB

**Device:** Xiaomi Redmi 10C (SM6225 `bengal`, Adreno 610, Vulkan backend `adreno`), Android 13,
Chrome 158.0.8127.107. Measured 2026-12-03. On desktop NVIDIA the same probes pass.

**What breaks:** in a `var<storage>` struct, any member whose byte offset is 32768 or more is
read and written at the wrong address. The member offset behaves like a **signed 16-bit** value:

| member offset (bytes) | read | write |
|---|---|---|
| 32 764 | correct | correct |
| 32 768 … 65 535 | 0 (offset goes negative, before the buffer) | dropped |
| 65 536 | lands on byte 0 of the buffer | lands on byte 0 |
| 65 540 | lands on byte 4 | lands on byte 4 |

It does not matter whether the member is a scalar, an array with a constant index or an array
with a dynamic index, whether the earlier member is `atomic<u32>` or `u32`, or whether the
data was written by the CPU or by a shader. Nested struct members are affected the same way
when their absolute offset crosses the limit.

**What works on the same device:**

- A flat `array<u32, N>` / `array<atomic<u32>, N>` indexed past 64 KiB (tested to 128 KiB,
  including `data[16384u + id.x]`).
- The same `GPUBuffer` bound twice in one bind group, the second binding at `offset: 65536`.
  Both bindings must be `read_write`: Dawn rejects one buffer as `read` and `read_write` in the
  same pass, even for ranges that do not overlap.

**Limits on that device:** adapter `maxStorageBuffersPerShaderStage` 16 (device default 8 unless
requested), `minStorageBufferOffsetAlignment` 256.

**Why it matters here:** the scope turns every buffer into one struct with its fields in order, so
any buffer over 32 KiB with more than one field hits this. In salina `Spatials`,
`SpatialSortWorkspace` and `XpbdAccumulators` all do. For example, `spatial_sort.values` (offset
256 KiB) aliases `keys[0..]`. The result is corrupted cell lists, so a collision loop never ends,
then the watchdog fires and Chrome reports `VK_ERROR_DEVICE_LOST` / `VK_TIMEOUT`.

**Workaround:** bind the buffer as `representation: "packed"`. It becomes one flat `array<u32>`, or
`array<atomic<u32>>` when the type has atomics, and the shader uses field accessors instead of
struct members (`README.md`, "Field accessors of packed buffers"). The bytes stay the same.
`limits: { maxStructMemberOffset: 32768 }` makes `link()` list the native buffers that still have
members past the line.

Splitting each such member into its own binding of the same buffer (offset aligned to 256) also
works on the device, but buffers with many members exceed the 16 storage bindings per stage.

On 2026-12-03 we decided not to work around this for a single old GPU. That changed on 2026-12-26:
we now want the lowest device requirements we can reach. Switching salina's five buffers and
measuring on the phone is the next step ([plan](move-wgsl-to-sandblaster.md)).

## Safari iOS: `atomicCompareExchangeWeak` does not compile

**Device:** iPhone, iOS 18.7, Safari (`Version/27.2`), adapter reported as `apple`.

**What breaks:** a minimal shader with `atomicCompareExchangeWeak` on `atomic<u32>` passes Dawn and
Naga validation, but `createComputePipelineAsync` fails in WebKit's Metal translation:
`field may not be qualified with an address space` in the generated
`__atomic_compare_exchange_result<thread unsigned int>`. `atomicAdd` and plain `f32` compute
compile.

A helper that contains CAS but is never called does not break the shader: salina's
`solveMeshCollisions` carries unused `atomicAddF32` / `atomicAddFixedClamped` and compiles. Every
salina shader that does call CAS (`mpmP2g`, `mpmGridSolve`, `solveMpmXpbdCollisions`,
`buildMeshTopology`, `claimVertexSplits`) fails, so physics does not start on that device.

Safari compiles WGSL with WebKit's own compiler (WGSL → MSL), not Tint. The error looks like a
bug in that compiler, not a missing feature, so a newer iOS may already have it fixed.

### Where salina uses CAS

Salina source paths, relative to `~/Projects/salina/packages/engine/src/shaders/`.

| purpose | shader | where | replace with |
|---|---|---|---|
| f32 add (no f32 `atomicAdd` in WGSL) | `mpmP2g` | ~30 calls of `atomicAddF32` on `mpm_grid`; `atomicAddF32Workgroup` on workgroup memory (`mpmP2g.wgsl:31`) | fixed-point `atomicAdd` with a scale per quantity |
| fixed-point add that saturates the **sum** | `solveMpmXpbdCollisions` (`xpbd_acc.thermal`, :221), `mpmGridSolve` (`xpbd_acc.forces`, :337) | `atomicAddFixedClamped` (`includes/helpers.wgsl:17`) | smaller scale with headroom to ±2³¹, clamp each contribution, clamp the sum on read. Plain `atomicAdd` once overflowed i32 and turned heat into negative temperatures, so check with a test. |
| bounded counter | `claimVertexSplits`, `allocateParticleCopy` (:17) | CAS on `xpbd_alloc.particleCount` up to `MESH_TOPOLOGY_PRIMARYCOMPONENT_LEN` | `idx = atomicAdd(&count, 1u); if (idx >= limit) { return sourceIdx; }`; every reader clamps with `min(count, limit)`. Shader readers already do (`finalizeGridSnapRadix`, `processSensors`) and so does `Physics.ts:4255`, but `readParticlesBack(alloc.particleCount)` (`Physics.ts:3804`, `:4463`) does not. |
| open-addressing hash insert | `claimVertexSplits`, `claimVertex` (:38, `splitKeys`, linear probing, `SPLIT_MASK`) and `buildMeshTopology` (:28 edge key, :46/:53 `faceA`/`faceB`) | genuine "claim if empty" | `atomicExchange` does not work: with shared slots, another thread can see the slot taken before the winner has written its key. Needs a different algorithm: sort `(edgeKey, faceId)` pairs, or per-vertex lists keyed by `u = min(v0, v1)` (`atomicAdd(&deg[u], 1u)`, then match `v = max(v0, v1)` in one thread per vertex). Several passes change. |

`solveMeshCollisions` includes both helpers but never calls them.

### Untested leads

1. **Newer iOS / Safari first.** If WebKit has fixed it, this becomes a product decision about the
   minimum supported iOS, not a rewrite.
2. **Syntax variants in a minimal shader on the same iPhone.** WebKit's MSL generator sometimes fails
   on one form only. Try `atomic<i32>` instead of `atomic<u32>`, `var<workgroup>` instead of
   `var<storage>`, `if (atomicCompareExchangeWeak(...).exchanged)` without `let`, and a local
   `var expected` instead of an expression argument. Already failed: `atomic<u32>` in storage with
   `let r = …; if (r.exchanged)` (`phoneTest.ts`). If any variant compiles, it is a cheap fix even for
   the hash inserts. Web Inspector from a Mac shows the exact Metal error line.
3. **Order of work if a newer iOS is affected too:** the f32 adds and the saturating adds first
   (fixed-point `atomicAdd` also removes CAS-loop contention on mobile GPUs), then the bounded counter,
   and the hash inserts last.

## Adreno 630 on Android 9: compatibility adapter only

**Device:** HTC U12+ (SDM845, Adreno 630, GLES driver V@331.0 from 2018-11, Vulkan 1.1), Android 9
(SDK 28), Chrome 138.0.7204.179. Measured 2026-12-04 over adb.

**What breaks:** there is no core WebGPU adapter. `navigator.gpu` exists, but `requestAdapter()` returns
`null` with no options, with `powerPreference: "high-performance"` or `"low-power"`, and with
`forceFallbackAdapter: true`. Only `requestAdapter({ featureLevel: "compatibility" })` returns an
adapter: vendor `qualcomm`, 5 features, `maxStorageBuffersPerShaderStage` 8.

The result is the same with `chrome://flags` `#enable-unsafe-webgpu` and `#enable-vulkan` both
enabled, even though `chrome://gpu` then reports `WebGPU: Hardware accelerated` and `Vulkan: Enabled`.
Dawn sees the Vulkan backend for Adreno 630, but its status there is `Blocklisted
(crbug.com/40643150)`. Chrome documents WebGPU on Android for Android 12 and later only.

**Why it matters here:** sandblaster creates a core device. Running on such a device would need
compatibility mode, with its lower limits and missing features, across sandblaster and salina. That
was not attempted for a single old phone.

**Note on the user agent:** Chrome's reduced user agent always says `Android 10; K`, whatever the
real version and model. Use `navigator.userAgentData.getHighEntropyValues(["platformVersion",
"model"])` or adb to know the real version and model.

## How these were measured

The probes live in bosho-trash (`~/Projects/games/bosho-trash`), for now:

- `src/gpu/gridProbe.ts`, opened with `?gridProbe`: struct layout, flat array, CPU→GPU read,
  member offsets around 32 KiB and 64 KiB, the same buffer bound twice, adapter limits and info.
  It prints `[mobile-probe] result grid-ok|grid-bad …` to the console.
- `src/phoneTest.ts`, opened with `?phoneTest`: user agent, real model and OS version (client
  hints), adapter info and key limits, whether a compatibility adapter exists when the core one
  is missing, compile tests for `atomicAdd`
  / CAS / `f32`, WGSL and pipeline errors, `device.lost`, a heartbeat every 10 s, and game events.
  It posts them to `/__phone-test`; the Vite plugin in `vite.config.ts` appends them to
  `/tmp/bosho-phone-tests.jsonl`.
- `scripts/phone-report.ts`: one line per phoneTest session from that log (model, OS, browser,
  GPU, outcome such as "works", "compatibility only", "DEVICE_LOST after N throws"). It is the
  starting point for new rows in the table above.
- `scripts/mobile-probe.sh <variant>`: over adb, it restarts Chrome on the phone, opens the URL
  with a probe query and waits for the result in the Vite log.

Console messages from the phone reach the dev server's log because Vite forwards client
`console.warn/error`. Anyone can run a probe by opening the URL, with no adb needed.
