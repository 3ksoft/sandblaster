# Etap 4: minimalne wymagania wobec urządzenia — plan

Cel: poszerzyć zgodność, jak się da. Punktem docelowym są domyślne limity trybu `featureLevel: "compatibility"`, urządzenia z [device-quirks.md](device-quirks.md) i Firefox. Ta decyzja z 2026-12-26 zastępuje decyzję z 2026-12-03 („nie obchodzimy Adreno 610”).

Etapy 0–3, czyli przeniesienie generatora WGSL ze `schema-pop` do `sandblaster`, są zrobione (2026-12-26). Ich opis jest w historii gita tego pliku, a obecny podział odpowiedzialności w [AGENTS.md](../AGENTS.md).

**Twarda zasada:** `sandblaster` nie modyfikuje `LayoutPlan`, a ten etap nie wymaga zmian w `schema-pop`. Bufor może wyjść w WGSL jako płaskie `array<u32>` albo `array<atomic<u32>>` zamiast `struct`, ale bajty zostają te same. Dzięki temu C# w Godocie, `tsCodec` i `LAYOUT.*` w `Physics.ts` dalej się z nim zgadzają.

## Stan saliny

Policzone z artefaktów 2026-12-26, po przełączeniu `Simulation`. Użycie w shaderach pochodzi z analizy tekstu od entry pointów.

| wymaganie | dziś | cel | gdzie poprawić |
|---|---|---|---|
| offset pola w structcie `storage` | 4 bufory `native` mają pola ≥ 32 KiB: `Spatials`, `XpbdAccumulators`, `SpatialSortWorkspace`, `MeshTopology` | < 32 KiB albo płaska tablica (Adreno 610) | shadery saliny |
| bufory `storage` w etapie vertex | najwyżej 3 (`particles`, `meshTriangles`, `meshBehindFluid`, `outline`) | 0 (compat) | renderer saliny |
| bufory `storage` w etapie fragment | najwyżej 1 | 4 (compat) | spełnione |
| bufory `storage` w compute | najwyżej 8 (w 7 programach) | 8 | spełnione, bez zapasu |
| wywołania na workgroup | 256 w `compactMpmActiveCells` i `scanGridSnap` | 128 (compat) | shadery saliny |
| `atomicCompareExchangeWeak` | 4 programy: `solveMpmXpbdCollisions`, `mpmGridSolve`, `buildMeshTopology`, `claimVertexSplits` | 0 (Safari iOS 18.7) | shadery saliny, zamienniki w [device-quirks.md](device-quirks.md) |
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
   - Zmiana: `representation: "packed"` w `physics.layout.ts` i `render.layout.ts`, a w shaderach akcesory zamiast pól. W pętli po uniach najpierw `simulation_forces_tag(k)`, a dopiero potem `unpack_game_object_as_force(simulation_forces(k))`: kopiowanie całej unii dla samego tagu spowolniło passy stref w Firefoksie czterokrotnie. Każde przełączenie mierzyć więc też w Firefoksie, bo Dawn tego nie pokazał.
   - **`Simulation` jest przełączony** (207 odwołań w 23 plikach). Na RTX 3060 krok fizyki kosztuje tyle samo: różnice median od −2,8% do +1,0% w scenach `xpbd-m`, `xpbd-max`, `mpm-10k` i `mixed-heavy`, po 3 przebiegi na przemian. Na Adreno 610 jeszcze niezmierzone. Artefakt renderera urósł o 19% (1,86 → 2,21 MB), bo linker wkleja `pack_*`/`unpack_*` wszystkich typów zagnieżdżonych w buforze, także nieużywanych.
   - Zostały `Spatials`, `XpbdAccumulators`, `SpatialSortWorkspace` i `MeshTopology`. `XpbdAccumulators` (`xpbd_acc`) wiążą w swoich shaderach `bosho-rush` i `mniam`, więc zmiana w nim wymaga poprawek w tych grach.
   - CAS w `buildMeshTopology` i `claimVertexSplits` idzie przez `&mesh_topology[mesh_topology_edges_key_word(slot)]`.
   - Zmierzyć też na desktopie. Zwykłe pola w buforach z atomikami (`collision_next`, `constraint_next`, `jacobiPrev`, `inside`) czyta się teraz przez `atomicLoad`, którego kompilator nie łączy ani nie zapamiętuje. Program, który bufor tylko czyta, powinien wiązać go jako `read-only-storage`: dostaje wtedy zwykłe `u32`.
   - Indeks poza tablicą trafia w sąsiednie pole, a nie jest przycinany do tablicy.
   - Po przełączeniu włączyć `limits` w definicjach saliny.
4. **Shadery saliny:** workgroup 128 w dwóch przebiegach, usunięcie CAS (najpierw sumy w `solveMpmXpbdCollisions` i `mpmGridSolve`, tablice haszujące na końcu), dane vertex bez `storage` tam, gdzie urządzenie go nie daje.
5. **Adapter compatibility:** gdy `requestAdapter()` zwraca `null`, druga próba z `featureLevel: "compatibility"`. Dopiero gdy powyższe działa, bo inaczej urządzenie wystartuje i padnie na limitach.

Widoczność bindingu według faktycznego użycia w etapie (`src/wgslUse.ts`) jest już zrobiona. Stąd niskie liczby buforów w vertex i fragment.

## Sprawdzenie po każdym kroku

- `sandblaster`: `bun run check` i `bun run test:gpu` (WGSL kontra kodek CPU na prawdziwym GPU), potem `bun run build`.
- `salina`: `bun run build`, `bun run check` pod `nix develop` (bez tego nie ma Nagi, a jest ostrzejsza od Tinta), `bun run test`.
- Testy fizyki 5.57 i 5.74 czasem oblewają niezależnie od zmian (5.57 w ok. 3% przebiegów). Powtórz je osobno, zanim uznasz to za regresję.

## Otwarte sprawy

- **Bufor `packed` bez jawnego `schema.autoPack`** ma dwa różne układy: CPU pakuje bity (`linkBuffer` w `src/engine.ts` bierze wtedy `autoPack: true`), a shader nie (`buildProgramPlans` w `src/linker.ts` bierze `false`). `{ on: "boolean", off: "boolean", a: "u4", b: "f32" }` ma 8 B po stronie CPU i 16 B w shaderze. Salina ustawia `autoPack: false`, więc jej to nie dotyczy. Do decyzji, który domyślny układ jest właściwy.
- **`schema-pop`, kodek CPU:** pod `autoPack` wąskie pole za ósmym bitem dostaje w planie `size: 1` i kodek je gubi. `{ x: "u4", y: "u8" }` rzuca `RangeError`. WGSL trzyma się planu; w `test/gpu/layout.suite.ts` ten przypadek jest oznaczony `todo`. Salina nie ma takich pól.
- **`krystal`** jest na razie poza zakresem. Przy powrocie do niego trzeba usunąć z `packages/schema/src/build.ts` wywołania usuniętych eksporterów (`ts` i `wgsl` pod opcją `wgslPath`) i przebudować artefakt.
- **`~/Projects/salina-mobile-probe`**, stara kopia saliny bez gita, importuje usunięty eksporter `wgsl`, więc `bun run schema` tam nie działa.
