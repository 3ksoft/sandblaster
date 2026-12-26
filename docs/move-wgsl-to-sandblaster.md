# Przeniesienie generatora WGSL ze `schema-pop` do `sandblaster` — plan

Ogólny plan scalenia całego generowania kodu WGSL (typów, stałych, `pack`/`unpack` i akcesorów pól) w jednym miejscu — w `@sandblaster/core` — nad niezmiennym `LayoutPlan` z `@schema-pop/core`.

## Cel i motywacja

Dziś generowanie WGSL jest rozbite między dwa repozytoria:

- `schema-pop/packages/exporter/src/exporters/wgsl.ts` generuje definicje typów, stałe symboli/tagów i funkcje `pack_*`/`unpack_*`.
- `sandblaster/src/accessors.ts` generuje chirurgiczne akcesory pojedynczych pól (`particles_pos(i)`, `particles_set_damage(i, v)`…), ręcznie dublując logikę rozkładu słów i bitów z `wgsl.ts`.
- `sandblaster/src/linker.ts` skleja oba źródła i dokładają trzecią kopię `hasAtomics()`.

Skutki:
1. Ta sama wiedza o układzie słów/bitów (`genRead`/`genWrite` vs `genUnpack`/`genPack`, `hasAtomics`, `fieldWords`, offsety unii) jest utrzymywana równolegle w dwóch miejscach i musi zgadzać się co do bitu.
2. Obejścia specyficzne dla GPU/kompilatorów WGSL zaczęły już trafiać do `schema-pop` (np. `MAX_BY_VALUE_BYTES = 8192` pod Tinta w Chromium 159), a przed nami kolejne obejścia z [device-quirks.md](device-quirks.md) (Adreno 610 ≥ 32 KiB, Naga/Firefox bez `ptr<storage, atomic>`, płaskie tablice atomowe).
3. Każda zmiana w codegenie WGSL wymaga kaskady buildów: `schema-pop` → `sandblaster` → `salina`.
4. Sama logika słów ma błędy z `vec3` (etap 2), powielone w obu miejscach.

Cel nadrzędny: zejść z wymagań wobec urządzenia do minimum (etap 4). Jeden emiter w jednym repo to warunek, żeby robić to bez kaskady buildów.

Po przeniesieniu cały kod emitujący WGSL żyje w `sandblaster`, a `@sandblaster/core` traci zależność od `@schema-pop/exporter`.

## Kontrakt ABI: co zostaje w `schema-pop`, a co idzie do `sandblaster`

**Twarda zasada:** `sandblaster` **nigdy nie modyfikuje `LayoutPlan`**. Traktuje go jako read-only kontrakt bajtów i bitów.

| Warstwa | Właściciel | Odpowiedzialność |
|---|---|---|
| Słownik typów (`u32`, `f32`, `vec2f`, `au32`…) | `@schema-pop/schema` | Wspólna definicja typów w ArkType |
| Analizator layoutu (`SchemaAnalyzer` → `LayoutPlan`) | `@schema-pop/core` | Jedyne źródło prawdy o `offset`, `size`, `paddedSize`, `stride`, `bitOffset`, `bitSize`, `align` |
| Eksportery hostowe (`ts:exports`, `ts:codec`, `csharp`, `rust`, `c`, `cpp`, `zig`, `jsonSchema`) | `@schema-pop/exporter` | Generowanie typów i kodeków CPU z `LayoutPlan` |
| Emiter WGSL (typy, stałe, `pack`/`unpack`, akcesory pól, obejścia quirków GPU) | `@sandblaster/core` | Generowanie kodu WGSL i bindingów czytających **te same bajty** z `LayoutPlan` |

Dzięki temu C# (`SalinaGpu.g.cs` w Godocie), Rust, `tsCodec` oraz `LAYOUT.*` w `Physics.ts` pozostają bit-w-bit zgodne z WGSL — nawet wtedy, gdy `sandblaster` wyemituje dany bufor jako płaskie `array<u32>` / `array<atomic<u32>>` zamiast `struct`.

## Stan wyjściowy (audyt powiązań)

### `sandblaster`
- `package.json`: zależność `@schema-pop/exporter` używana wyłącznie w 2 plikach:
  - `src/linker.ts`: `exportPlan(typesPlan, "wgsl", { outputStyle: "types" })` i `{ outputStyle: "helpers" }` (4 wywołania).
  - `src/accessors.ts`: `toSnakeCase`.
- `packages/*` (`gui`, `kit`, `native`, `net`, `vector`): brak bezpośrednich importów `@schema-pop/exporter`.

### `schema-pop`
- `packages/exporter/src/exporters/wgsl.ts` (716 linii) — korzysta tylko z typów z `@schema-pop/schema` (`LayoutPlan`, `TypePlan`, `Field`, `FieldPlan`, `WGSL_PREDECLARED_ALIASES`) oraz drobnych pomocników z `exporterTools.ts` (`isRichType`, `toSnakeCase`, formatowanie nazw).
- `packages/exporter/src/{api.ts,index.ts,exporters/index.ts}` — rejestracja pluginu `wgsl`.
- `packages/tests/exporter/wgsl.test.ts` — główny zestaw testów jednostkowych emitera WGSL.
- `packages/tests/csharp/godot-smoke.ts` — test kodeka C# w Godocie; bierze strukturę `Particle` z `exportPlan(plan, "wgsl")`.
- `packages/schema` i testy analizatora (`analyzer*.test.ts`) używają słownika `wgsl` z `@schema-pop/schema` — **to zostaje w `schema-pop`**.

### Konsumenci poza `sandblaster`
- `salina/packages/schema/src/cli.ts`: generuje jeszcze `engine/src/shaders/includes/schema.wgsl` i `codec.wgsl`, choć shadery fizyki i renderera linkuje już wyłącznie `sandblaster`.
- `salina/packages/engine/scripts/check-abi.ts`: jedyny konsument `schema.wgsl` — porównuje stałe tagów unii w artefakcie z `schema.wgsl` (zamiast z `schema.json` / `LayoutPlan`).
- `krystal`: **poza zakresem tego planu.** Przy powrocie do niego trzeba usunąć z `packages/schema/src/build.ts` nieużywaną opcję `wgslPath` i wywołanie usuniętego eksportera `ts` (linia 76) oraz przebudować artefakt.

## Etapy

Każdy etap kończy się konkretną weryfikacją i może być osobnym, bezpiecznym commitem.

### Etap 0: Punkt odniesienia — zrobione 2026-12-26

1. Dokończyć i zacommitować bieżące poprawki w `schema-pop`, potem `bun run build`. Usunięcie ustawienia `mode` zmienia `LayoutPlan`, a plany są zapisane w artefaktach saliny (`"mode":"binary"`).
2. Przebudować `sandblaster` i artefakty saliny (fizyka i renderer), zachować je do porównań.

Bez tego diff z etapu 1 miesza zmiany w `schema-pop` z przenosinami.

### Etap 1: Przeniesienie emitera WGSL 1:1 do `sandblaster` — zrobione 2026-12-26

Wynik: `src/wgslEmit.ts` (`emitWgsl(plan)` → `types` i `helpers`), testy i snapshoty w `test/wgslEmit.test.ts`. Artefakty saliny bajt w bajt takie same jak w punkcie odniesienia, testy fizyki 238/238 (2 pominięte). Opcje nazewnictwa i `paddingStyle` nie przeszły: linker ich nie używał, a `paddingStyle` nie działało.

Cel: przenieść logikę z `schema-pop/packages/exporter/src/exporters/wgsl.ts` do `sandblaster` **bez zmiany ani jednego znaku wygenerowanego WGSL**.

1. Dodać w `sandblaster/src/wgsl/` (lub `src/wgslEmit.ts` + drobne helpery) emiter WGSL nad `LayoutPlan` z przeniesionymi pomocnikami (`toSnakeCase`, `isRichType`, `hasAtomics`).
2. Przełączyć `src/linker.ts` (4 wywołania `exportPlan(..., "wgsl", ...)`) i `src/accessors.ts` (`toSnakeCase`) na lokalny moduł.
3. Przenieść testy z `schema-pop/packages/tests/exporter/wgsl.test.ts` do `sandblaster/test/wgslEmit.test.ts`.
4. Usunąć `@schema-pop/exporter` z `sandblaster/package.json`.

**Gotowe gdy:**
- `bun run check` i `bun run build` w `sandblaster` przechodzą na zielono,
- przebudowa artefaktów w `salina` (`bun run build && bun run check`) daje **pliki identyczne z punktem odniesienia z etapu 0**,
- `salina`: `bun run test` przechodzi bez regresji.

### Etap 2: Scalenie wspólnej logiki `wgslEmit` + `accessors.ts` + `linker.ts` — zrobione 2026-12-26

Wynik: `src/wgslLayout.ts` to jedyne miejsce, które wie, jak bajty planu mają się do słów, bitów i typów WGSL. Zgodność z kodekiem CPU sprawdza `bun run test:gpu` (`test/gpu/layout.suite.ts`).

- 2a i 2b powstały razem, bo wspólny generator od razu bierze kroki i rozmiary z planu. Artefakty saliny nie są bajt w bajt takie same: 77 z 78 shaderów jest równoważnych po znormalizowaniu białych znaków, stałych w indeksach i nazw zmiennych pętli. W jednym doszło `@size(16)` na końcu `XpbdWorkspace`, żeby rozmiar structa zgadzał się z planem.
- Poza `vec3` błędne były też: tablice bajtów i shortów, wektory `u8`/`u16`, znak w `i8`/`i16`, małe structy, unie z wyrównaniem 1 lub 2 bajtów i structy z atomikami.
- Znane i otwarte, po stronie `schema-pop`: pod `autoPack` wąskie pole za ósmym bitem dostaje w planie `size: 1` i kodek CPU je gubi. WGSL trzyma się planu; w zestawie GPU ten przypadek jest oznaczony `todo`.

Cel: usunąć duplikację między generowaniem `pack`/`unpack` a akcesorami pól, żeby cała wiedza o mapowaniu `LayoutPlan` → słowa/bity WGSL istniała dokładnie raz, i poprawić w niej `vec3`.

**2a. Scalenie (bez zmiany wygenerowanego WGSL)**

1. Wyciągnąć wspólny moduł layoutu WGSL w `sandblaster` (np. `src/wgsl/layout.ts`):
   - jedna implementacja `hasAtomics` (w wariancie z `linker.ts` i `accessors.ts`, który wchodzi też w `optional`; wersja ze `schema-pop` tego nie robi), `wordCount` / `fieldWords`, `cleanWgslType`, `getFieldLayout` (słowo, przesunięcie bitowe, rozmiar bitowy),
   - jeden sparametryzowany generator `emitFieldRead` / `emitFieldWrite` (dla `raw[k]` w `pack`/`unpack` oraz dla `buf[i][k]` / `buf[base + k]` w akcesorach).
2. Przepiąć `src/accessors.ts` i `src/linker.ts` na ten wspólny moduł.

**2b. Poprawka `vec3` (osobny commit)**

Plan layoutu i kodek TS są poprawne, błędny jest tylko WGSL. Oba przypadki dotyczą `pack`/`unpack` i akcesorów:

| schemat (bufor `packed`) | plan | dziś w WGSL |
|---|---|---|
| `dirs: "vec3f[] == 4"` | `stride: 16` | krok 3 słów (12 B), więc elementy od drugiego trafiają w złe miejsce |
| `Dir: "vec3f"` jako pole `d: "Dir"` | `size: 12`, `paddedSize: 16` | `unpack_words_to_dir(raw: array<u32, 4>)` dostaje `array<u32, 3>`, czyli niezgodny typ |

Przyczyna: emiter sam wylicza długości (`len * fieldWords`), zamiast brać je z planu. Zasada dla wspólnego modułu:
- krok w tablicy to zawsze `stride` z planu,
- helper typu ma szerokość `paddedSize`, ale zapis pola rusza tylko słowa z `size`. W `{ d: "Dir", tail: "f32" }` pole `tail` leży na offsecie 12, więc zapis czterech słów `d` by je nadpisał.

**2c. Testy zgodności z `PopCodec`**

Ten sam bajt w bajt bufor: zapis kodekiem → odczyt w WGSL i odwrotnie, przez `pack`/`unpack` i przez akcesory. Przypadki: pola bitowe, wektory `u8`, oba przypadki `vec3` wyżej, zagnieżdżone structy, unie.

WGSL trzeba tu wykonać, a `bun run check` działa na atrapie urządzenia. Potrzebny jest Dawn w Node, którego `sandblaster` jeszcze nie ma. Wzór: `salina/packages/engine/src/testing/node.ts` i `scripts/test.ts` (pułapki w [headless.md](headless.md)). Osobna komenda, np. `bun run test:gpu`, żeby `check` dalej nie wymagał GPU.

**Gotowe gdy:**
- w `sandblaster/src` istnieje dokładnie jedna implementacja `hasAtomics` i jedna logika kodowania pól w słowach,
- po 2a artefakty saliny są identyczne z punktem odniesienia; po 2b różnią się co najwyżej w miejscach z `vec3`,
- `bun run check` i `bun run test:gpu` w `sandblaster` oraz `bun run build && bun run check && bun run test` w `salina` przechodzą.

### Etap 3: Sprzątnięcie `schema-pop` i przestarzałych śladów w `salina`

Cel: zamknąć migrację po stronie `schema-pop` i usunąć martwe pliki `schema.wgsl` / `codec.wgsl` w Salinie.

Termin jest dowolny, byle po etapie 1; nie blokuje etapów 2 i 4. Kolejność kroków w środku ma znaczenie: `cli.ts` saliny importuje `wgsl` wprost, więc krok 2 musi wejść przed krokiem 4. Od końca etapu 1 kopia w `schema-pop` jest zamrożona i poprawki robimy tylko w `sandblaster`.

1. W `salina/packages/engine/scripts/check-abi.ts`: porównywać stałe tagów i rozmiary słów w artefakcie bezpośrednio z `engine/dist/schema.json` (`LayoutPlan`) i `util/codec.ts` zamiast z `schema.wgsl`.
2. W `salina/packages/schema/src/cli.ts`: usunąć generowanie `schema.wgsl` i `codec.wgsl` (zostają `codec.ts`, `layout.ts`, `schema.json`, `SalinaGpu.g.cs`, `SalinaEngine.g.cs`).
3. W `schema-pop/packages/tests/csharp/godot-smoke.ts`: wpisać strukturę WGSL `Particle` ręcznie. Test sprawdza kodek C#, nie emiter.
4. W `schema-pop`: usunąć eksporter `wgsl` z `packages/exporter` (i jego testy z `packages/tests/exporter/wgsl.test.ts`), dopisać wpis do `schema-pop/CHANGELOG.md` oraz przebudować `schema-pop` (`bun run build`). **Zostaje** `packages/schema` (słownik `wgsl` dla definicji typów) oraz testy analizatora.
5. Poprawić dokumentację, która mówi, że WGSL generuje `schema-pop`: `AGENTS.md` w obu repo, `schema-pop/docs/exporters.md`, globalny `AGENTS.md` w `config-builder`.

**Gotowe gdy:**
- `bun run typecheck && cd packages/tests && bun test` w `schema-pop` na zielono,
- `bun run build && bun run check && bun run test` w `salina` na zielono bez generowania `schema.wgsl` i `codec.wgsl`.

### Etap 4 (cel docelowy): Minimalne wymagania wobec urządzenia

Ten etap to właściwy powód całej operacji. Decyzja z 2026-12-26 zastępuje tę z 2026-12-03 („nie obchodzimy Adreno 610”): poszerzamy zgodność, jak się da. Punktem docelowym są domyślne limity trybu `featureLevel: "compatibility"`, urządzenia z [device-quirks.md](device-quirks.md) i Firefox. Bez zmian w `schema-pop` i w `LayoutPlan`.

Stan saliny z artefaktów (2026-12-26; użycie w shaderach policzone analizą tekstu od entry pointów):

| wymaganie | dziś | cel | gdzie poprawić |
|---|---|---|---|
| offset pola w structcie `storage` | 5 buforów `native` ma pola ≥ 32 KiB: `Simulation`, `Spatials`, `XpbdAccumulators`, `SpatialSortWorkspace`, `MeshTopology` | < 32 KiB albo płaska tablica (Adreno 610) | linker + shadery saliny |
| bufory `storage` w etapie vertex | najwyżej 3 (było 7–8, przed zawężeniem widoczności) | 0 (compat) | renderer saliny |
| bufory `storage` w etapie fragment | najwyżej 1 (było 7–8) | 4 (compat) | spełnione |
| bufory `storage` w compute | najwyżej 8 | 8 | spełnione, bez zapasu |
| wywołania na workgroup | 256 w `compactMpmActiveCells` i `scanGridSnap` | 128 (compat) | shadery saliny |
| `atomicCompareExchangeWeak` | 4 programy: `solveMpmXpbdCollisions`, `mpmGridSolve`, `buildMeshTopology`, `claimVertexSplits` | 0 (Safari iOS 18.7) | shadery saliny, zamienniki w [device-quirks.md](device-quirks.md) |
| `ptr<storage, …>` w parametrach | 0 | 0 (Naga/Firefox) | spełnione, pilnować |

Do sprawdzenia osobno: pozostałe ograniczenia trybu compatibility (tekstury, reguły WGSL) w rendererze saliny.

**Firefox** (162.0.1, Linux, NVIDIA, headless; 2026-12-26): poprawność jest, wydajność nie.
- Kompiluje się 78/78 pipeline'ów saliny (fizyka 61, renderer 17), testy fizyki z `/tests` przechodzą 239/239.
- Wydajność jest fatalna (obserwacja, bez pomiaru). Osobny temat na później: rozdzielić czas GPU, czas JS i czekanie na odczyty (`mapAsync`), dopiero potem szukać poprawek.
- Warunek dla nowego emitera: wygenerowany WGSL przechodzi też przez Nagę (`bun run check` saliny pod `nix develop`), bo jest ostrzejsza od Tinta.

Od najtańszego:

1. **Linker:**
   - **zrobione 2026-12-26:** widoczność bindingu według faktycznego użycia w etapie (`src/wgslUse.ts`). Binding nieużywany zostaje w layoucie z widocznością 0; sprawdzone w Chromium i Firefoksie,
   - strażnik offsetu 32 KiB: opcjonalny check (`maxStructMemberOffset: 32768`), zgłaszający błąd przy linkowaniu, jeśli dowolny bufor `native` ma pole structa na offsecie ≥ 32 KiB. To samo dla liczby buforów na etap i rozmiaru workgroup.
2. **Płaskie bufory bez zmiany ABI w `accessors.ts`:**
   - indeksowane pola tablicowe w structach `packed` bez atomików (dla `Simulation` w Salinie — 60 KB, 207 odwołań),
   - płaski wariant `array<atomic<u32>, N>` dla dużych structów z atomikami (`Spatials`, `XpbdAccumulators`, `SpatialSortWorkspace`, `MeshTopology`) z chirurgicznymi akcesorami modułowymi (zero `ptr<storage, atomic>` w parametrach → pełna zgodność z Nagą/Firefoksem i Godotem) oraz stałymi bazami słów tam, gdzie shader potrzebuje bezpośredniego `&buf[BASE + i]`.
3. **Przełączenie 5 buforów w Salinie i pomiar na realnym sprzęcie** (telefon Adreno 610 + laptop `10.1.1.4`) — na podstawie pomiarów decyzja o profilu „lite” w Salinie vs osobnym `salina-lite`.
4. **Shadery saliny:** workgroup 128 w dwóch przebiegach, usunięcie CAS (najpierw sumy w `solveMpmXpbdCollisions` i `mpmGridSolve`, tablice haszujące na końcu), dane vertex bez `storage` tam, gdzie urządzenie go nie daje.
5. **Adapter compatibility:** gdy `requestAdapter()` zwraca `null`, druga próba z `featureLevel: "compatibility"`. Dopiero gdy powyższe działa, bo inaczej urządzenie wystartuje i padnie na limitach.

## Ustalenia

1. Eksporter `wgsl` znika z `@schema-pop/exporter`; termin bez znaczenia (etap 3).
2. Emiter WGSL w `@sandblaster/core` jest wewnętrzny. Po etapie 3 nikt z zewnątrz go nie potrzebuje.
3. Błędy `vec3` poprawiamy w `sandblaster` (etap 2b), nie w `schema-pop`.
4. `krystal` jest na razie poza zakresem.
