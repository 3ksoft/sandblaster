# Plan Migracji Silnika Fizyki: v1 → v2 (schema-driven)

Dokument opisuje przejście fizyki z ręcznie spinanego potoku (`src/physics/`) na potok w pełni
generowany ze schematu (`src/physics/v2/`). Cel jest spójny z `ROADMAP_DETAILED.md` §4 i §2.E:
**jedno źródło prawdy** dla layoutu GPU, bindingów i parametrów strojenia — eliminacja ręcznych
deklaracji `@group/@binding`, magic numberów i hacków typu `(window as any).mpmBulkModulus`.

Architektura docelowa pozostaje bez zmian: czysty Lagrangian **XPBD + MPM** (roadmap §1). Migracja
dotyczy *infrastruktury*, nie modelu fizycznego — żaden krok solvera nie zmienia się numerycznie.

---

## 1. Co już gotowe (prerekwizyty)

Generator `@schema-pop` jest gotowy do v2; trzy bugi naprawione i zweryfikowane round-tripem:

* **Binding-as-schema** — `PhysicsPipeline` deklaruje `Binding<group, binding, access, T>`,
  z czego generują się jednocześnie `bindings.wgsl` (`@group/@binding`) i `GpuBindings.ts`
  (`GPUBindGroupLayout`). Koniec ręcznego utrzymywania dwóch list w zgodzie.
* **Metadane GUI w schemacie** — `cs/cc/cb` w `SimulationParams` niosą `min/max/step/category/description`,
  z których DevTools może wygenerować panel. To bezpośrednio spłaca dług §2.E.
* **`atomic` jako metadata** — `ca()/caArr()` → WGSL `atomic<u32>` / `array<atomic<i32>, N>`.
  Layout CPU/codec niezmieniony. Zastosowane na `MpmGridNode` (6 pól) i `PhysicsData.xpbd_forces`.
* **Bitfield codegen** — `ParticleFlags` (`u1/u1/u1/u5`) pakuje/odczytuje poprawnie w WGSL i TS
  (zastępuje ręczne maskowanie `object_data` z v1).

> ⚠️ Bun rozwiązuje `@schema-pop/*` przez `dist/`, nie `src/`. Po każdej zmianie w schema-pop:
> `cd packages/<pkg> && bun build ./src/index.ts --outdir ./dist --target node --packages external`.
> Docelowo wpiąć w skrypt build monorepo.

---

## 2. Mapa różnic v1 → v2 (bindingi grupy 0)

| v1 binding | bufor v1 | dostęp | status w v2 | decyzja |
|---|---|---|---|---|
| 0 | `particles` | rw | ✅ zachowany (0) | — |
| 1 | `constraints` | rw | ✅ zachowany (1) | — |
| 2 | `obstacles` | rw | ⚠️ teraz `storage-read` (2) | potwierdzić, że nic nie pisze do obstacles |
| 3 | `params` | uniform | ✅ zachowany (3) | reconcile pól (patrz §4) |
| 4 | `commands` | read | ❌ usunięty | był atrapą — OK, drop |
| 5 | `grid` (hash) | rw atomic i32 | ❌ brak | **fold → `PhysicsData`** (§3) |
| 6 | `next_node` | rw i32 | ❌ brak | **fold → `PhysicsData`** (§3) |
| 7 | `queries` | read | ❌ brak | osobny binding lub fold (§3) |
| 8 | `queryResults` | rw | ❌ brak | osobny binding lub fold (§3) |
| 9 | `particlesSnap` | read | ❌ brak | **fold → `PhysicsData`** (§3) |
| 10 | `physics_data` | rw | ✅ zachowany (10) | rozbudowa zawartości |
| grupa 1, b.0 | SDF mask tex | texture | ✅ `terrainMask` | — |

`PhysicsData` v2 zawiera dziś: `xpbd_forces`, `mpm_particles`, `mpm_grid`, `terrain_sdf`,
`jfa_seeds`, `jfa_seeds_ping`. Brakuje w nim odpowiedników buforów kolizji i snapshotu.

---

## 3. Decyzja architektoniczna: konsolidacja w `PhysicsData`

Filozofia v2 to „jeden bufor roboczy" zamiast wielu bindingów. Rekomendacja: **dorzucić brakujące
bufory robocze do `PhysicsData`**, korzystając z właśnie dodanego wsparcia `atomic`:

```ts
PhysicsData: {
    xpbd_forces:     caArr("i32", 114688),          // już jest
    collision_grid:  caArr("i32", 4096),            // hash przestrzenny (v1 binding 5)
    collision_next:  "i32[] == <MAX_PARTICLES>",    // listy łączone (v1 binding 6)
    particles_snap:  "Particle[] == <MAX_PARTICLES>",// snapshot do hashu (v1 binding 9)
    mpm_particles:   "MpmParticle[] == 30000",
    mpm_grid:        "MpmGridNode[] == 16384",
    terrain_sdf:     "f32[] == 131072",
    jfa_seeds:       "vec2f[] == 131072",
    jfa_seeds_ping:  "vec2f[] == 131072",
}
```

**Zapytania (`Query`/`QueryResult`)** — **ustalono: osobny bind group (grupa 2)**, bo cykl ich
życia (zapis z CPU → odczyt async) jest inny niż buforów symulacji i nie chcemy ich w gorącym
`PhysicsData`. Struktury już są w schemacie, brakuje tylko `Binding<...>` — dopisać do
`PhysicsPipeline` jako `Binding<2, 0, 'storage-read', Query[]>` / `Binding<2, 1, 'storage-write', QueryResult[]>`.

**Decyzja (zafiksowana):** kolizje + snapshot → fold do `PhysicsData`; zapytania → osobny bind group.

> Uwaga WGSL: w połączonym `PhysicsData` każde pole atomic (`xpbd_forces`, `collision_grid`,
> `mpm_grid.*`) wolno dotykać **wyłącznie** przez `atomicLoad/Add/Exchange/Store`; pola nie-atomic
> (`mpm_particles`, `terrain_sdf`, `particles_snap`, `jfa_*`) — normalnie.

---

## 4. Reconcile `SimulationParams`

v1 i v2 mają rozjechane pola (v1: `mpm_damping`, `isPaused`, `phase`; v2: `mpmDamping`, brak
`isPaused/phase`). Przed portem shaderów trzeba ustalić finalny zestaw:

1. Zinwentaryzować pola czytane w `*.wgsl` v1 vs zadeklarowane w v2 `SimulationParams`.
2. Dla każdej zaszytej stałej z `mpm.wgsl` (pływalność 15/38, próg 0.08 itd. — dług §2.E) zdecydować:
   przenieść do `SimulationParams` (z `cs(...)`) czy zostawić jako const WGSL.
3. Zsynchronizować nazwy pól ze starym `SimParams.ts` (`SIM_PARAMS`) tak, by panel DevTools
   generował się z metadanych schematu, nie z osobnego rejestru → docelowo `SimParams.ts` znika.

---

## 5. Fazy migracji

### Faza M0 — domknięcie schematu `gpu_v2.ts` `Status: ✅ zrobione`
* ✅ Dodano `collision_grid` (atomic), `collision_next`, `particles_snap` do `PhysicsData` (§3).
  `PhysicsData` urósł 5 873 408 → 6 479 616 B; jest teraz nadzbiorem v1 + bufory kolizji.
* ✅ Dodano `Query`/`QueryResult` jako osobny bind group (grupa 2) w `PhysicsPipeline`.
* ✅ Reconcile `SimulationParams`: dodano `isPaused`, `phase` (wewnętrzne) i `enableEdgeCollisions`
  (debug). Rozjazd `mpm_damping` → `mpmDamping` rozwiązujemy przy porcie shaderów (M1), nie w schemacie.
  `params.pad` z v1 znika (generator auto-paduje). `SimulationParams` = 176 B.
* ✅ Przegenerowano; typecheck czysty, atomic obecne, brak `_pad_flags`.
* ⏳ Do zrobienia: rozmiary tablic wyrazić przez nazwane stałe (`MAX_PARTICLES`, `MPM_GRID_RES²`)
  zamiast literałów — drobny refaktor, można zrobić przy M2 (gdy `Physics.ts` v2 i tak importuje stałe).

### Faza M1 — port shaderów WGSL do `v2/wgsl/` `Status: ✅ zrobione`
* ✅ Wszystkie 6 shaderów (`helpers/sdf/interop/xpbd/mpm/coupling.wgsl`) sportowane do `v2/wgsl/`.
* ✅ Bindingi i structy: wyłącznie auto-gen (`bindings.wgsl` + `structs.wgsl`); manualne deklaracje
  usunięte z `helpers.wgsl` (został slim — `atomicAddF32`, `MPM_FP_SCALE`, `getInvMass`, `getCellIDClamp`,
  `sample_terrain_sdf`).
* ✅ Renames wykonane: `physics_data`→`physicsData`, `grid[..]`→`physicsData.collision_grid[..]`,
  `next_node[..]`→`physicsData.collision_next[..]`, `particlesSnap`→`physicsData.particles_snap`,
  `terrain_mask`→`terrainMask`, `params.mpm_damping`→`params.mpmDamping`, `params.pad`→`params.jfaStep`.
* ✅ `(p.object_data >> 16u) & 2u` → `unpack_particle_flags(p.flags).isAlwaysSimulated`.
* ✅ `processCommands` no-op usunięty (commands binding zniknął).
* ✅ Query mask vs `p.object_data` → `unpack_particle_flags(p.flags).material_type & q.mask`
  (decyzja: 5-bit `material_type` jako tag; default `mask=0xFFFFFFFF` dalej matchuje wszystko;
  queries to obecnie martwy kod — brak callerów; bogatsze tagowanie dodamy `tag: u32` przy realnej potrzebie).
* ✅ Read-only `obstacles` zweryfikowane — żaden ported shader nie pisze do `obstacles[..]`.
* ✅ `v2/wgsl/index.ts` składa moduł w kolejności: `structs + bindings + helpers + sdf + interop +
  xpbd + mpm + coupling` (1360 linii, 51KB).
* ⚠️ Walidacja runtime (kompilacja WGSL na realnym GPU) zostaje na M4 — `naga` lokalnie niedostępne,
  a pełny test wymaga uruchomienia w przeglądarce.

### Faza M1.5 — tabela materiałów MPM `Status: ✅ zrobione`

Spłata długu §2.E z roadmap: per-material właściwości zamiast mieszania per-particle
(`MpmParticle.bulkModulus/gamma`) + globalne (`params.buoyancyMethane/flameExpansion/...`)
+ hack `(window as any).mpmBulkModulus`. **Dyskusja DU/flat** w trzech podejściach
(biggest-variant struct, heterogeniczne bindingi per klasa, wielokrotne per-typ) → wybrane
**flat struct + DU-typing na CPU**: WGSL nie ma tagged union, więc DU degeneruje się do
biggest-variant; flat struct z neutralnymi defaultami daje to samo bez branchingu.

* ✅ Nowy struct `MpmMaterial` (11 pól × 4B = 44B; 32 typów = 1.4KB total) jako
  `materials: Binding<0, 4, 'storage-read', MpmMaterial[]>`.
* ✅ Pola: `bulkModulus`, `gamma`, `negativePressureScale`, `pressureMultMax`, `buoyancy`,
  `compressionBuoyancyCoeff`, `flameExpansion`, `flameBurnout`, `volumeExpansionRate`,
  `massLossRate`, `smokeColor`. Wartości neutralne (0, 1.0, 1e9) sprawiają że pole nieaktywne
  dla materiału jest no-op.
* ✅ Usunięte z `MpmParticle`: `bulkModulus`, `gamma` (–8B/cząstkę = **–240KB** total).
  `MpmParticle` = 72B (było 80B).
* ✅ Usunięte z `SimulationParams`: `mpmBulkModulus`, `mpmGamma`, `buoyancyMethane`,
  `buoyancyFlame`, `flameExpansion`, `flameBurnout` (–32B). Zostają **grid-global**:
  `mpmDamping`, `mpmDrag` (fizycznie operują na siatce, nie na cząstce).
* ✅ `mpm.wgsl` v2: `let mat = materials[pt.type_mat];` raz w P2G, raz w G2P (przed
  cycle-of-life, po stanie transitions). Wszystkie `if (pt.type_mat == X)` parametryzujące
  buoyancy/expansion/burnout/pressure-clamp **zniknęły**. Zostają tylko strukturalne:
  `pt.type_mat <= 3u` (fluid vs solid) i `pt.type_mat == 2u` (ignicja: tylko metan zapala się
  na ogień — to state transition, nie param).
* ⏳ Do zrobienia w M2: CPU-side tabela `MATERIALS: Record<MaterialKind, Material>` z
  TypeScript discriminated union, adapter `pack(m: Material): MpmMaterial`, alokacja
  bufora 32×`SIZEOF_MpmMaterial`, upload przy starcie. Hack `(window as any).mpmBulkModulus`
  i pole `bulkModulus` w `WaterBrushTool` / `PhysicsUtils.ts` znikają — pełna spłata §2.E.
* ⚠️ `MpmParticle.type_mat: u32` jest nieograniczone schemowo; CPU musi trzymać w [0, 31].
  W M2 rozważyć clamp w shaderze (`materials[min(pt.type_mat, 31u)]`) albo enum/u5.

### Faza M2 — `Physics.ts` / `PhysicsState.ts` v2 `Status: ✅ zrobione`
* ✅ `src/physics/v2/Materials.ts` — TS discriminated union (water/oil/methane/fire/solid) +
  `pack()` adapter → flat `MpmMaterial` z neutralnymi defaultami; `DEFAULT_MATERIALS` z
  wartościami z v1; `buildMaterialsBuffer()` produkuje 32×44B = 1408B.
* ✅ `src/physics/v2/PhysicsState.ts` — rozmiary z `SIZEOF_*`, serializacja przez v2 Codec,
  ParticleFlags pakowane bitowo (input flags byte: bit0=selected, 1=isAlwaysSim, 2=isStatic;
  appearance → material_type 5 bitów). Graph-coloring 1:1. Stałe offsety pól constraintu/
  particle do partial updateów (`updateParticlePos`, `applyImpulse`, `updateConstraintAnchor`,
  `removeConstraintColor`).
* ✅ `src/physics/v2/Physics.ts` — bind group layouts z `PHYSICS_PIPELINE_BINDINGS`
  (group 0/1/2), jeden uniwersalny `pipelineLayout`. `materials` upload raz przy starcie.
  Dummy 1×1 mask texture (bo group 1 musi być zawsze związane).
  Pełen port `step()` + `rebuildSDF()`.
* ✅ `src/physics/v2/PhysicsQueries.ts` — port na group 2 + nowe SIZEOF_Query=32 /
  SIZEOF_QueryResult=96; `OFFSET_NUM_QUERIES = 112` (z v2 Codec).
* ✅ `src/physics/v2/PhysicsUtils.ts` — `spawnFluid` **bez** `bulk`/`gamma` (per-material teraz).
  `isMpmAreaOccupied` z nowymi offsetami (mass=56, stride=72).
* ✅ Typecheck: 0 błędów w `src/physics/v2/**`.
* ✅ Smoke test alokacji (bez WebGPU): mirror CPU, allocate/setParticle/setConstraint/
  assignColor wszystko działa; rozmiary buforów zgodne z `SIZEOF_*` × MAX_*.
* ⚠️ Pozostałe twarde stałe offsetów w Physics.ts: `OFFSET_MPM_PARTICLES = 2097152`,
  `OFFSET_TERRAIN_SDF = 5256576`, `OFFSET_JFA_STEP = 88`, `OFFSET_NUM_QUERIES = 112`.
  Pochodzą z `serializePhysicsData`/`serializeSimulationParams` w v2 Codec — sprawdzić
  po każdej zmianie schematu. Docelowo: dorobić `OFFSET_*` exporter w schema-pop.

### Faza M3 — integracja runtime + GUI `Status: do zrobienia`
* Podmienić import w `AppEngine`/`EditorEngine` na `physics/v2`.
* Panel DevTools generować z metadanych `SimulationParams` (kill hacka `window.mpmBulkModulus`).
* Usunąć v1 (`src/physics/*.ts` + `wgsl/`) dopiero po przejściu walidacji M4.

### Faza M4 — walidacja `Status: do zrobienia`
* `bun run test:mpm` na **realnym GPU** (Playwright + system Chromium, NON-headless).
* Walidacja w żywej apce (`bun run dev`): kropla wody zlewa się i spływa bez jittera; free-fall
  z `9.81 m/s²`; ogień/dym propaguje. Testy syntetyczne nie wyłapują regresji feelingu.
* Porównanie klatka-w-klatkę zachowania v1 vs v2 na tej samej scenie (brak regresji numerycznej).

---

## 6. Ryzyka i pułapki

* **Reordering pól** (std430) — bezpieczny tylko przy dostępie po nazwie; `gpu.md` to wyrocznia.
* **`obstacles` read-only** w v2 — jeśli jakiś pas pisał do obstacles, trzeba zmienić access.
* **Stałe `MPM_GRID_RES`** — w v1 rozmiary `mpm_grid`/`mpm_solid` to ręczne stałe w `helpers.wgsl`
  (roadmap §4). W v2 wynikają ze schematu — przy podbiciu rozdzielczości (roadmap Faza 5) zmienia
  się **jedną liczbę w `gpu_v2.ts`**, a nie w wielu plikach. To upraszcza roadmap Fazę 5.
* **`mpm_solid`** (voxelizacja krawędzi, roadmap §2.D) — w v1 NIE istnieje jako osobny bufor;
  szczelność krawędzi obsługuje istniejący `terrain_sdf` (256×512). v2 `PhysicsData` ma to samo,
  więc nic nie brakuje — potwierdzić ścieżkę rasteryzacji krawędzi przy porcie shaderów (M1).
* **Dwa generatory** (`cli.ts` v1 + `cli_v2.ts`) współistnieją — fixy w schema-pop dotykają obu;
  po migracji usunąć v1 i `cli.ts`.

---

## 7. Co ta migracja odblokowuje w roadmapie

* **§2.E (dług „jedno źródło prawdy")** — spłacony: bindingi, parametry i panel z jednego schematu.
* **Faza 2 (coupling MPM→XPBD)** — `xpbd_forces` jako atomic w `PhysicsData` jest gotowe; wpięcie
  `coupled_collision` w `step()` to już tylko dispatch.
* **Faza 5 (rozdzielczość MPM)** — zmiana `MPM_GRID_RES` w jednym miejscu zamiast ręcznej synchr.
* **Fazy 3/4 (granular, sleeping, buffer splitting)** — czysty, generowany layout ułatwia dodawanie
  pól do `MpmParticle`/`PhysicsData` bez ręcznego liczenia offsetów.
