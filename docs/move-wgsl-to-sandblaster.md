# Etap 4: minimalne wymagania wobec urządzenia — plan

Cel: poszerzyć zgodność, jak się da. Punktem docelowym są domyślne limity trybu `featureLevel: "compatibility"`, urządzenia z [device-quirks.md](device-quirks.md) i Firefox. Ta decyzja z 2026-12-26 zastępuje decyzję z 2026-12-03 („nie obchodzimy Adreno 610”).

Etapy 0–3, czyli przeniesienie generatora WGSL ze `schema-pop` do `sandblaster`, są zrobione (2026-12-26). Ich opis jest w historii gita tego pliku, a obecny podział odpowiedzialności w [AGENTS.md](../AGENTS.md).

**Twarda zasada:** `sandblaster` nie modyfikuje `LayoutPlan`, a ten etap nie wymaga zmian w `schema-pop`. Bufor może wyjść w WGSL jako płaskie `array<u32>` albo `array<atomic<u32>>` zamiast `struct`, ale bajty zostają te same. Dzięki temu C# w Godocie, `tsCodec` i `LAYOUT.*` w `Physics.ts` dalej się z nim zgadzają.

## Stan saliny

Policzone z artefaktów 2026-12-26, po etapie 3. Użycie w shaderach pochodzi z analizy tekstu od entry pointów.

| wymaganie | dziś | cel | gdzie poprawić |
|---|---|---|---|
| offset pola w structcie `storage` | 5 buforów `native` ma pola ≥ 32 KiB: `Simulation`, `Spatials`, `XpbdAccumulators`, `SpatialSortWorkspace`, `MeshTopology` | < 32 KiB albo płaska tablica (Adreno 610) | linker + shadery saliny |
| bufory `storage` w etapie vertex | najwyżej 3 (`particles`, `meshTriangles`, `meshBehindFluid`, `outline`) | 0 (compat) | renderer saliny |
| bufory `storage` w etapie fragment | najwyżej 1 | 4 (compat) | spełnione |
| bufory `storage` w compute | najwyżej 8 (w 7 programach) | 8 | spełnione, bez zapasu |
| wywołania na workgroup | 256 w `compactMpmActiveCells` i `scanGridSnap` | 128 (compat) | shadery saliny |
| `atomicCompareExchangeWeak` | 4 programy: `solveMpmXpbdCollisions`, `mpmGridSolve`, `buildMeshTopology`, `claimVertexSplits` | 0 (Safari iOS 18.7) | shadery saliny, zamienniki w [device-quirks.md](device-quirks.md) |
| `ptr<storage, …>` w parametrach | 0 | 0 (Naga/Firefox) | spełnione, pilnować |

Do sprawdzenia osobno: pozostałe ograniczenia trybu compatibility (tekstury, reguły WGSL) w rendererze saliny.

**Firefox** (162.0.1, Linux, NVIDIA, headless): poprawność jest, wydajność nie.
- Kompiluje się 78/78 pipeline'ów saliny (fizyka 61, renderer 17), testy fizyki z `/tests` przechodzą.
- Wydajność jest fatalna (obserwacja, bez pomiaru). Osobny temat na później: rozdzielić czas GPU, czas JS i czekanie na odczyty (`mapAsync`), dopiero potem szukać poprawek.

## Kroki, od najtańszego

1. **Strażnik limitów w linkerze:** opcjonalny check (`maxStructMemberOffset: 32768`), który zgłasza błąd przy linkowaniu, jeśli dowolny bufor `native` ma pole structa na offsecie ≥ 32 KiB. To samo dla liczby buforów na etap i rozmiaru workgroup.
2. **Płaskie bufory bez zmiany ABI w `accessors.ts`:**
   - indeksowane pola tablicowe w structach `packed` bez atomików (dla `Simulation` w salinie: 58 KB, 207 odwołań, z tego 152 do `simulation.params`),
   - płaski wariant `array<atomic<u32>, N>` dla dużych structów z atomikami (`Spatials`, `XpbdAccumulators`, `SpatialSortWorkspace`, `MeshTopology`). Akcesory są modułowe i nie biorą `ptr<storage, atomic>` w parametrach, więc działają też w Nadze i Godocie. Tam, gdzie shader potrzebuje wprost `&buf[BASE + i]`, dostaje stałe z bazami słów.
3. **Przełączenie 5 buforów w salinie i pomiar na realnym sprzęcie** (telefon Adreno 610 + laptop `10.1.1.4`). Na podstawie pomiarów decyzja o profilu „lite” w salinie albo osobnym `salina-lite`.
4. **Shadery saliny:** workgroup 128 w dwóch przebiegach, usunięcie CAS (najpierw sumy w `solveMpmXpbdCollisions` i `mpmGridSolve`, tablice haszujące na końcu), dane vertex bez `storage` tam, gdzie urządzenie go nie daje.
5. **Adapter compatibility:** gdy `requestAdapter()` zwraca `null`, druga próba z `featureLevel: "compatibility"`. Dopiero gdy powyższe działa, bo inaczej urządzenie wystartuje i padnie na limitach.

Widoczność bindingu według faktycznego użycia w etapie (`src/wgslUse.ts`) jest już zrobiona. Stąd niskie liczby buforów w vertex i fragment.

## Sprawdzenie po każdym kroku

- `sandblaster`: `bun run check` i `bun run test:gpu` (WGSL kontra kodek CPU na prawdziwym GPU), potem `bun run build`.
- `salina`: `bun run build`, `bun run check` pod `nix develop` (bez tego nie ma Nagi, a jest ostrzejsza od Tinta), `bun run test`.
- Testy fizyki 5.57 i 5.74 czasem oblewają niezależnie od zmian (5.57 w ok. 3% przebiegów). Powtórz je osobno, zanim uznasz to za regresję.

## Otwarte sprawy po etapach 0–3

- **`schema-pop`, kodek CPU:** pod `autoPack` wąskie pole za ósmym bitem dostaje w planie `size: 1` i kodek je gubi. `{ x: "u4", y: "u8" }` rzuca `RangeError`. WGSL trzyma się planu; w `test/gpu/layout.suite.ts` ten przypadek jest oznaczony `todo`. Salina nie ma takich pól.
- **Structy `native` z polami `u8`/`u16`** mogą po cichu rozjechać się z planem, bo WGSL nie ma tych typów. W sprawdzonych artefaktach tak się nie dzieje. Do decyzji: błąd w linkerze, najlepiej razem ze strażnikiem z kroku 1.
- **`krystal`** jest na razie poza zakresem. Przy powrocie do niego trzeba usunąć z `packages/schema/src/build.ts` wywołania usuniętych eksporterów (`ts` i `wgsl` pod opcją `wgslPath`) i przebudować artefakt.
- **`~/Projects/salina-mobile-probe`**, stara kopia saliny bez gita, importuje usunięty eksporter `wgsl`, więc `bun run schema` tam nie działa.
