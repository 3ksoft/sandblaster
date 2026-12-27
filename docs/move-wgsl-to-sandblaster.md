# Etap 4: minimalne wymagania wobec urządzenia — plan

Cel: poszerzyć zgodność, jak się da. Punktem docelowym są domyślne limity trybu `featureLevel: "compatibility"`, urządzenia z [device-quirks.md](device-quirks.md) i Firefox. Ta decyzja z 2026-12-26 zastępuje decyzję z 2026-12-03 („nie obchodzimy Adreno 610”).

Etapy 0–3, czyli przeniesienie generatora WGSL ze `schema-pop` do `sandblaster`, są zrobione (2026-12-26). Ich opis jest w historii gita tego pliku, a obecny podział odpowiedzialności w [AGENTS.md](../AGENTS.md).

**Twarda zasada:** `sandblaster` nie modyfikuje `LayoutPlan`, a ten etap nie wymaga zmian w `schema-pop`. Bufor może wyjść w WGSL jako płaskie `array<u32>` albo `array<atomic<u32>>` zamiast `struct`, ale bajty zostają te same. Dzięki temu C# w Godocie, `tsCodec` i `LAYOUT.*` w `Physics.ts` dalej się z nim zgadzają.

## Stan saliny

Policzone z artefaktów 2026-12-26, po przełączeniu wszystkich 5 dużych buforów i przycinaniu nieużywanych helperów. Użycie w shaderach pochodzi z analizy tekstu od entry pointów.

| wymaganie | dziś | cel | gdzie poprawić |
|---|---|---|---|
| offset pola w structcie `storage` | 0 buforów `native` ≥ 32 KiB (wymuszane w buildzie: `maxStructMemberOffset: 32768`) | < 32 KiB albo płaska tablica (Adreno 610) | spełnione |
| gęste numery `@group` (bez dziur) | wszystkie 61 + 17 programów spakowane (`compactGroups: true`, `denseBindGroups: true`) | brak dziur przed `arrayLength()` (Adreno 610) | spełnione |
| bufory `storage` w etapie vertex | najwyżej 3 (`particles`, `meshTriangles`, `meshBehindFluid`, `outline`) | 0 (compat) | renderer saliny |
| bufory `storage` w etapie fragment | najwyżej 1 | 4 (compat) | spełnione |
| bufory `storage` w compute | najwyżej 8 (w 7 programach) | 8 | spełnione, bez zapasu |
| wywołania na workgroup | najwyżej 128 (`compactMpmActiveCells`, `scanGridSnap`, `radixScanGlobal` obniżone z 256; wymuszane: `maxComputeInvocationsPerWorkgroup: 128`) | 128 (compat) | spełnione |
| `atomicCompareExchangeWeak` | 2 programy: `buildMeshTopology`, `claimVertexSplits` (sumy w `solveMpmXpbdCollisions` i `mpmGridSolve` zastąpione stałoprzecinkowym `atomicAdd`) | 0 (Safari iOS 18.7) | shadery saliny, zamienniki w [device-quirks.md](device-quirks.md) |
| `ptr<storage, …>` w parametrach | 0 | 0 (Naga/Firefox) | spełnione, pilnować |

Do sprawdzenia osobno: pozostałe ograniczenia trybu compatibility (tekstury, reguły WGSL) w rendererze saliny.

**Firefox** (162.0.1, Linux, RTX 3060, headless):
- Kompiluje się 78/78 pipeline'ów saliny (fizyka 61, renderer 17), testy fizyki z `/tests` przechodzą.
- Najwięcej kosztowały pętle, które kopiowały słowa do `tmp` w `unpack_*` i getterach. Tint się ich pozbywa, Naga nie. Generator czyta teraz takie wartości (do 64 słów) jednym wyrażeniem. Czas kroku fizyki w ms, sceny ze `stress.suite.ts`:

  | scena | Firefox przed | Firefox teraz | Chromium |
  |---|---|---|---|
  | `xpbd-m` | 13,9 | 9,0 | 6,7 |
  | `mixed-heavy` | 45,0 | 17,1 | 15,4 |

  `mpm-10k` jest za krótka na ten pomiar (czekanie w Firefoksie ma ziarno 100 ms). Kolumna Chromium jest sprzed tej zmiany.
- `onSubmittedWorkDone()` i `mapAsync()` kończą się dopiero przy następnym `submit` albo co 100 ms. W pętli rysującej co klatkę to ok. 16 ms (w Chromium 1 ms), bez niej pełne 100 ms. Kod, który czeka na GPU krok po kroku, będzie w Firefoksie wolny mimo szybkich shaderów.
- Następny do sprawdzenia jest `resolvePenetrations` w `xpbd-m`: ok. 5 ms, w Chromium 2,4 ms.

## Kroki, od najtańszego

Kroki 1 i 2 są zrobione (2026-12-26), opis w `README.md`: „Limits for weaker devices” (`src/limits.ts`) i „Field accessors of packed buffers” (`src/accessors.ts`). Wszystkie akcesory pięciu dużych buforów saliny w wersji płaskiej kompilują się w Dawnie i Nadze.

3. **Przełączenie 5 buforów w salinie i pomiar na realnym sprzęcie** (telefon Adreno 610 + laptop `10.1.1.4`). Na podstawie pomiarów decyzja o profilu „lite” w salinie albo osobnym `salina-lite`.
   - **Wszystkie 5 buforów (`simulation`, `spatials`, `xpbd_acc`, `spatial_sort`, `mesh_topology`) są przełączone na `packed`** (2026-12-26), `bosho-rush` i `mniam` zaktualizowane, `limits` (`maxStructMemberOffset: 32768`, `maxStorageBuffersPerShaderStage: 8`, `maxStorageBuffersInFragmentStage: 4`) włączone w definicjach fizyki i renderera. Programy, które tylko czytają bufor z atomikami, dostają automatycznie `read-only-storage` (zwykłe `u32`).
   - Po dodaniu przycinania nieużywanych `pack_*`/`unpack_*` w linkerze artefakty mocno schudły: fizyka 4,58 → **3,00 MiB**, renderer 2,21 → **1,47 MiB**. `bun run check` (Dawn + Naga: 61/61 i 17/17), `engine` (212/212) i `sandbox` (26/26) przechodzą.
   - Pomiar desktop (RTX 3060, `--suite stress`, Dawn): `xpbd-m` gpu=9,31 ms (wall 8,15 ms), `xpbd-max` gpu=17,77 ms (wall 16,94 ms), `mpm-10k` gpu=1,74 ms (wall 2,08 ms), `mixed-heavy` gpu=18,34 ms (wall 18,72 ms) — niewielki narzut ~1–2 ms w `resolvePenetrations`/`solveMeshCollisions`, gdzie `xpbd_acc` jest `read_write` i zwykłe pola (`inside`, `collisionFilter`, `collisionGhost`) idą przez `atomicLoad`.
   - **Pomiar na Redmi 10C (Adreno 610, Android 13, Chrome `159.0.8154.112`, 2026-12-26):**
     - **Poprawność:** zero `VK_ERROR_DEVICE_LOST`. `bosho-trash ?mobileProbe` przechodzi do końca (`frames=232`, **59,9 FPS**, mediana 16,7 ms, p95 19,0 ms); `salina-toy` działa przy **60,2 FPS** (mediana 16,6 ms); testy `/tests?test=5.4` (`5.4`–`5.4d`) przechodzą.
     - **Sandometer (ms/krok, domyślne 4 podkroki / 16 iteracji Jacobiego / 3 iteracje kolizji / siatka MPM 256²):**
       - `empty`: wall 2,39 ms (gpu 0 ms)
       - `xpbd-tiny` (400 P, 1050 C): wall **49,7 ms**, gpu 48,9 ms — `solveMeshCollisions(×12)` 29,2 ms, `solveConstraints(×4)` 10,5 ms, `resolvePenetrations(×4)` 3,8 ms
       - `xpbd-s` (1920 P, 5040 C): wall **294,1 ms**, gpu 288,6 ms — `solveMeshCollisions(×12)` 189,6 ms, `solveConstraints(×4)` 48,6 ms, `resolvePenetrations(×4)` 37,0 ms
       - `mpm-3k` (3000 MPM): wall **120,7 ms**, gpu 89,6 ms — `mpmGridSolve(×4)` 35,2 ms, `mpmG2p(×4)` 34,0 ms, `solveMpmXpbdCollisions(×4)` 8,5 ms, `mpmP2g(×4)` 5,8 ms
       - `mpm-10k` (10000 MPM): wall **249,6 ms**, gpu 215,9 ms — `mpmG2p(×4)` 113,3 ms, `mpmGridSolve(×4)` 34,6 ms, `solveMpmXpbdCollisions(×4)` 28,0 ms, `mpmP2g(×4)` 18,3 ms
       - `mixed-s` (400 P, 896 C, 2000 MPM) — **po naprawie `OpArrayLength`/sparse `@group`** (`compactGroups: true` + `denseBindGroups: true`): wall **163,8 ms**, gpu **115,5 ms**, `zeroMpmStart = 0/2000` — `mpmGridSolve(×4)` 37,6 ms, `mpmG2p(×4)` 26,1 ms, `solveMeshCollisions(×12)` 18,0 ms, `solveConstraints(×4)` 8,3 ms, **`solveMpmXpbdCollisions(×4)` 5,3 ms** (przed naprawą: 1040,0 ms, bo `buildMpmSortKeys` z `@group(0,2,3)` po `finalizeConstraintGrid` `@group(0,1,3)` dostawało `arrayLength(&mpm_particles) == 0` — patrz [device-quirks.md](device-quirks.md#adreno-610-arraylength-with-sparse-bind-groups)).
     - **Po optymalizacjach MPM (aktywne kafle 8×8 `dispatchWorkgroupsIndirect` w `mpmGridSolve` + wydzielenie `mpmReactions` z `mpmG2p`, 100% bez zmiany fizyki, 2026-12-26):**
       - `mixed-s` (400 P, 896 C, 2000 MPM, 26 aktywnych kafli): wall **118,8 ms**, gpu **70,1 ms** — `solveMeshCollisions(×12)` 17,4 ms, `mpmG2p(×4)` **12,8 ms** (było 26,1), `mpmReactions(×4)` 5,0 ms, `mpmGridSolve(×4)` **2,1 ms** (było 37,6 — **18× szybciej!**)
       - `mpm-3k` (3000 MPM, 26 aktywnych kafli): wall **93,8 ms**, gpu **49,3 ms** (było 89,6) — `mpmG2p(×4)` **18,9 ms** (było 40,0), `mpmReactions(×4)` 6,9 ms, `mpmGridSolve(×4)` **2,3 ms** (było 36,2 — **16× szybciej!**)
       - `mpm-10k` (10000 MPM, 72 aktywne kafle): wall **208,1 ms**, gpu **163,8 ms** (było 215,9) — `mpmG2p(×4)` **62,8 ms** (było 113,3), `mpmReactions(×4)` 25,0 ms, `mpmGridSolve(×4)` **6,9 ms** (było 34,6 — **5× szybciej!**)
     - **Wnioski pod wydajność na low-end GPU:**
       1. `mpmGridSolve` nie jest już wąskim gardłem (~2 ms na Adreno 610, **0,17 ms** na Vega 7).
       2. W `mpmG2p` (ablacja na 10k MPM na Adreno 610) ~59% czasu zajmują nadal pętle po `spatials_constraint_grid` (`nearest_mpm_edge` i kotwica `boundary_dist`).
       3. `solveMeshCollisions(×12)` (60–66% kosztu XPBD) to mnożnik `substeps=4 × collisionIterations=3`; profil mobilny (`substeps=2`, `collisionIterations=1`) zetnie całość ~2–4×.
   - **Pomiar na laptopie `lap-kr` (`10.1.1.4`, AMD Ryzen 7 PRO 4750U / Radeon Vega 7 `amd/gcn-5`, NixOS, Chromium 150 headless z `--ozone-platform=headless --disable-gpu-sandbox`, 2026-12-26):**
     - Adapter: `amd/gcn-5`, `timestamp-query: true`, `maxStorageBuffersPerShaderStage = 16`, `maxComputeWorkgroupStorageSize = 65536`.
     - **Sandometer przed optymalizacjami MPM (ms/krok):**
       - `empty`: wall 1,26 ms (gpu 0 ms)
       - `xpbd-tiny` (400 P, 1050 C): wall **10,3 ms**, gpu **8,1 ms** — `solveMeshCollisions(×12)` 2,62 ms, `solveConstraints(×4)` 1,49 ms, `resolvePenetrations(×4)` 1,15 ms
       - `xpbd-s` (1920 P, 5040 C): wall **31,9 ms**, gpu **15,7 ms** — `solveConstraints(×4)` 4,91 ms, `solveMeshCollisions(×12)` 3,70 ms, `resolvePenetrations(×4)` 3,29 ms
       - `mpm-3k` (3000 MPM): wall **17,8 ms**, gpu **8,4 ms** (span 15,7 ms) — `mpmGridSolve(×4)` 4,66 ms, `radix_sort_mpm(×4)` 1,41 ms, `mpmP2g(×4)` 0,62 ms, `mpmG2p(×4)` 0,58 ms
       - `mpm-10k` (10000 MPM): wall **23,7 ms**, gpu **13,0 ms** (span 20,5 ms) — `mpmGridSolve(×4)` 5,00 ms, `radix_sort_mpm(×4)` 3,24 ms, `mpmG2p(×4)` 1,60 ms, `mpmP2g(×4)` 1,44 ms
       - `mixed-s` (640 P, 1680 C, 2000 MPM): wall **29,3 ms**, gpu **16,5 ms** (span 24,3 ms) — `mpmGridSolve(×4)` 4,64 ms, `solveMeshCollisions(×12)` 2,83 ms, `solveConstraints(×4)` 1,98 ms
     - **Sandometer po aktywnych kaflach 8×8 i wydzieleniu `mpmReactions` (gpu ms/krok):**
       - `mpm-3k`: gpu **3,40 ms** (było 8,4 — **2,5× szybciej**; `mpmGridSolve(×4)` **0,17 ms**, `mpmG2p(×4)` 0,33 ms, `mpmReactions(×4)` 0,21 ms)
       - `mpm-10k`: gpu **6,33 ms** (było 13,0 — **2,1× szybciej**; `mpmGridSolve(×4)` < 0,35 ms, `mpmG2p(×4)` 0,69 ms, `mpmReactions(×4)` 0,49 ms)
       - `mixed-s` (400 P, 896 C, 2000 MPM): gpu **10,56 ms** (`mpmGridSolve(×4)` < 0,35 ms)
   - **Sweep minimalnych parametrów solvera na 212 testach `--suite engine` (2026-12-26):**
     Górny limit (`Math.min`) nakładany na `substeps`, `collisionIterations` i `constraintIterations`. 10 testów (`1.5`, `5.20`, `5.21`, `5.22`, `5.23`, `5.24`, `5.24b`, `5.32`, `5.33`, `10.2d`) ma w kodzie twarde `subDt = 0.016 / 4` (np. liczenie `prevPos` lub asercja `params.dt`), więc przy `sub < 4` oblewają niezależnie od stabilności fizyki — wydzielono je w osobnej kolumnie.

     | limit `sub / col / iter` | pass / 212 | realne faile | twarde `dt/4` | co puszcza |
     |---|---:|---:|---:|---|
     | **`4 / 2 / 8`** | **212** | **0** | 0 | nic — 100% testów przechodzi |
     | **`4 / 1 / 16`** | **211** | **1** | 0 | tylko `5.68` (ciężka bryła na drugą prosto i rogiem) |
     | **`4 / 1 / 8`** | **211** | **1** | 0 | identycznie jak `4 / 1 / 16` |
     | `4 / 1 / 4` | 202 | 10 | 0 | rozplątywanie (`5.10`, `5.63`, `5.27`, `5.70`), półka (`5.19`), sprzężenie MPM (`5.37`), `10.4f` |
     | `3 / 2 / 16` | 197 | **5** | 10 | `5.4d`, `5.4e` (woda przy ścianach/ostrych kątach), `5.60` (żwir pod wodą), `5.27`, `10.4f` |
     | `3 / 1 / 16` | 196–197 | **5–6** | 10 | jw. + `5.68` |
     | `3 / 1 / 8` | 196 | **6** | 10 | jw. (8 iteracji nadal równe 16) |
     | `2 / 2 / 16` | 187 | **15** | 10 | MPM przy ścianach i żwirze (`5.4d`, `5.4e`, `5.17`, `5.25`, `5.28`, `5.28b`, `5.59`–`5.61`, `5.75`), półki (`5.19`, `5.48`), `5.27`, `5.68`, `10.4f` |
     | `2 / 1 / 16` | 184 | **18** | 10 | jw. + `5.63`, `5.31`, `5.36` |
     | `2 / 1 / 8` | 185 | **17** | 10 | praktycznie to samo co `2 / 1 / 16` |
     | `1 / 1 / 16` | 161 | **41** | 10 | masowa degradacja MPM (przemiany fazowe, para, ogień, kolidery, pompy, woda/żwir) |

     **Wnioski do presetów:**
     - `constraintIterations = 8` (zamiast 16) nie powoduje ani jednego nowego faila przy `sub = 4, 3, 2`; poniżej 8 (przy 4) sypią się kolizje i rozplątywanie.
     - `collisionIterations = 2` (zamiast 3) przechodzi **212/212**; `collisionIterations = 1` psuje wyłącznie ekstremalne zderzenie ciężkiej bryły (`5.68`), a tnie koszt `solveMeshCollisions` 3× względem gier na `col = 3`.
     - **Pełna jakość bez nadmiaru:** `sub = 4, col = 2, iter = 8` (212/212).
     - **Profil low-end:** `sub = 3, col = 1, iter = 8` (6 realnych failów brzegowych; 4× mniej `solveMeshCollisions`, 25% mniej MPM).
     - **Profil mobile „lite” (Adreno 610):** `sub = 2, col = 1, iter = 8` (6× mniej `solveMeshCollisions`, 2× mniej MPM; bez gwarancji na gęsty żwir pod wodą i ostre kąty konturu z samych krawędzi). `sub = 1` nie nadaje się do MPM.
   - **Profile jakości per gra i tryby MPM jako efekt (`salina`, 2026-12-27):**
     Dodano `PHYSICS_PROFILES`, `Physics.applyProfile(name | config, overrides?)`, `getProfile()`, pola `mpmMode` (`"full" | "effect" | "ballistic"`), `mpmEveryN`, `mpmMaxParticles` oraz shader `mpmBallistic.wgsl` i flagę `MPM_FLAG_NO_XPBD_FEEDBACK` w `SimulationState.mpmFlags`. Wszystkie profile zachowują pełne XPBD oraz zrywanie więzów / pękanie brył.
     Pomiar wall ms/krok na **Redmi 10C (Adreno 610)** (`mixed-s`: 360 P, 2032 zrywalnych C + 2000 MPM; `mpm-3k`: 3000 MPM; 0 błędów WebGPU):

     | Profil | Konfiguracja | `mixed-s` (ms / FPS) | `mpm-3k` (ms / FPS) |
     |---|---|---:|---:|
     | `legacy` | `4/3/16, full, cap 16k` | 137,7 ms (7,3) | 79,1 ms (12,6) |
     | `desktop` | `4/2/8, full, cap 16k` | 121,2 ms (8,3) | 77,8 ms (12,8) |
     | `balanced` | `3/1/8, full, cap 4096` | 86,8 ms (11,5) | 61,8 ms (16,2) |
     | `mobile` | `3/1/8, effect, every2, cap 1500` | 62,8 ms (15,9) | 28,1 ms (35,6) |
     | `mobileLite` | `2/1/8, ballistic, every1, cap 1000` | **22,6 ms (44,4)** | **2,88 ms (347)** |
   - **Test live `bosho-trash` na Redmi 10C i optymalizacja pętli krawędziowych (2026-12-27):**
     - `tearCrossedConstraints` i `resolvePenetrations`: akcesory pól + wczesny reject po grupie i AABB (zero zmian fizyki, 212/212 testów); na Adreno 610 `tearCrossedConstraints` spadło `8,5 ms → 1,7 ms`, `resolvePenetrations` `5,3 ms → 3,0 ms`.
     - Wydzielono niskorejestrowy `solveMpmXpbdCollisionsLite.wgsl` dla trybów `"effect"` i `"ballistic"` (`xpbd_acc` jako `read-only-storage`, bez kwasu/ciepła/raportu/sił zwrotnych).
     - Na tej samej żywej stercie 6 przedmiotów w `bosho-trash` (~570–640 P, ~2200–2500 C, ~940–1420 MPM, z `?prof` bez batchingu):
       - `legacy (4/3/16 full)`: **172,8 ms / klatkę (5,8 FPS)** (GPU watchdog)
       - `balanced (3/1/8 full)`: `gpuMs` **331,8 ms**, **146,3 ms / klatkę (6,8 FPS)** (`solveMpmXpbdCollisions`: 116,3 ms / ×3 = 38,8 ms/substep)
       - `mobile (3/1/8 effect, every2, Lite)`: `gpuMs` **78,6 ms**, **67,8 ms / klatkę (14,7 FPS)** (`solveMpmXpbdCollisionsLite`: **5,59 ms / ×2 = 2,8 ms/substep — 13,9× szybciej!**)
       - `mobileLite (2/1/8 ballistic, every1, Lite)`: `gpuMs` **51,1 ms**, **38,9 ms / klatkę (25,7 FPS)**
   - Godot (`build-shaders.ts`: 68 compute + 8 MPM render SPIR-V) zaktualizowany i przebudowany.
4. **Shadery saliny:** workgroup 128 w dwóch przebiegach, usunięcie CAS (najpierw sumy w `solveMpmXpbdCollisions` i `mpmGridSolve`, tablice haszujące na końcu), dane vertex bez `storage` tam, gdzie urządzenie go nie daje.
5. **Adapter compatibility:** gdy `requestAdapter()` zwraca `null`, druga próba z `featureLevel: "compatibility"`. Dopiero gdy powyższe działa, bo inaczej urządzenie wystartuje i padnie na limitach.

Widoczność bindingu według faktycznego użycia w etapie (`src/wgslUse.ts`) jest już zrobiona. Stąd niskie liczby buforów w vertex i fragment.

## Sprawdzenie po każdym kroku

- `sandblaster`: `bun run check` i `bun run test:gpu` (WGSL kontra kodek CPU na prawdziwym GPU), potem `bun run build`.
- `salina`: `bun run build`, `bun run check` pod `nix develop` (bez tego nie ma Nagi, a jest ostrzejsza od Tinta), `bun run test`.
- Testy fizyki 5.57 i 5.74 czasem oblewają niezależnie od zmian (5.57 w ok. 3% przebiegów). Powtórz je osobno, zanim uznasz to za regresję.

## Otwarte sprawy

- **`schema-pop`, kodek CPU:** pod `autoPack` wąskie pole za ósmym bitem dostaje w planie `size: 1` i kodek je gubi. `{ x: "u4", y: "u8" }` rzuca `RangeError`. WGSL trzyma się planu; w `test/gpu/layout.suite.ts` ten przypadek jest oznaczony `todo`. Salina nie ma takich pól.
- **`krystal`** jest na razie poza zakresem. Przy powrocie do niego trzeba usunąć z `packages/schema/src/build.ts` wywołania usuniętych eksporterów (`ts` i `wgsl` pod opcją `wgslPath`) i przebudować artefakt.
- **`~/Projects/salina-mobile-probe`**, stara kopia saliny bez gita, importuje usunięty eksporter `wgsl`, więc `bun run schema` tam nie działa.
