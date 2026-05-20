# Szczegółowy Plan Rozwoju i Architektura Silnika: "Salina"

Ten dokument zawiera analizę techniczną, rejestr osiągniętych kamieni milowych oraz zunifikowaną mapę drogową projektu po strategicznym przejściu na czystą architekturę Lagrangian (**XPBD + MPM**).

---

## 1. Strategiczny Zwrot Architektoniczny (Decyzja Techniczna)

Wycofaliśmy się z potoku Eulerian (siatki MAC dla wody i gazu) na rzecz **czystego potoku Lagrangian (XPBD dla ciał stałych + MPM dla płynów i gazów)**. 

### Dlaczego siatka MAC była ślepym zaułkiem?
* **Narzut pamięciowy (Memory Bandwidth):** Rozdzielczości rzędu $1024 \times 2048$ wymagały milionów iteracji Jacobiego dla ciśnienia na klatkę, co dławiło przepustowość VRAM.
* **Problem nieszczelności (Seepage):** Próby kolizji wody z wierzchołkami XPBD powodowały, że płyn przeciekał przez krawędzie trójkątów siatki (brak ciągłości geometrycznej barier).
* **Złożoność couplingu:** Dwukierunkowa wymiana pędu między odkształcalną siatką dynamiczną (skały) a siatką Euleriana generowała niestabilności numeryczne.

### Dlaczego XPBD + MPM to optymalne rozwiązanie?
* **100% zachowanie masy:** Cząstki MPM z definicji nie znikają i nie wyciekają.
* **Wydajność:** Symulujemy tylko aktywne cząstki (np. 30k), a nie miliony komórek nieaktywnego tła.
* **Ciągłość barier:** Dynamicznie rasteryzujemy brzegowe krawędzie XPBD bezpośrednio do SDF siatki pomocniczej MPM (`mpm_solid`), co daje absolutną szczelność.

---

## 2. Podsumowanie Zrealizowanych Prac

### A. Emerytura potoku MAC (MAC Grid Retirement) `Status: Gotowe`
* Bezlitośnie usunięto stary kod siatkowy oraz nieudaną architekturę „unified": `WaterSim.ts`, `GasSim.ts`, `UnifiedSim.ts`, `water.wgsl`, `gas.wgsl`, schematy `*_Unified` oraz powiązane testy.
* **Wymiary świata:** `BOUNDS = 51.2 m × 102.4 m` (`src/core/constants.ts`).
* **Siatka pomocnicza MPM:** kwadratowa, `MPM_GRID_RES² = 128² = 16384` komórek nad domeną `MPM_DOMAIN = 103` jednostek świata (`src/physics/types.ts`) → ~0.8 m na komórkę. (Wartości `1024 × 2048` / 5 cm z wcześniejszych wersji tego dokumentu dotyczyły porzuconej siatki MAC i były nieaktualne.)
* **Uwaga o stabilności:** próba podbicia `MPM_GRID_RES` do 256 destabilizuje sim („gotowanie" cząstek). Człon ciśnienia P2G skaluje się jak `invDx²` (rośnie 4× przy połowieniu `dx`), a odstęp spawnu z pędzla (`WaterBrushTool` = 0.27) daje wtedy <4 cząstek/komórkę. Patrz Faza 5.

### B. Eliminacja dryfu i błędów matematycznych MPM `Status: Gotowe`
* **Poprawka Matrix Multiplication:** Usunięto błąd pomylonych indeksów wiersz-kolumna przy mnożeniu $F_{n+1} = (I + \Delta t \cdot C) F_n$ w `mpm_g2p`.
* **Fizyczne uwolnienie ścinania (Shear Relaxation):** Dla płynów i gazów resetujemy $F$ do macierzy tożsamościowej $I$ w każdej klatce, a stopień kompresji $J$ całkujemy bezpośrednio z dywergencji pola prędkości. Całkowicie wyeliminowało to nienaturalny przyrost energii kinetycznej płynu (MPM nie eksploduje i spływa pod wpływem grawitacji z idealnym przyspieszeniem $9.81\text{ m/s}^2$).

### C. Fizyka Gazów i Organiczna Propagacja Ognia `Status: Gotowe`
* **Pływalność (Buoyancy):** Lekki gaz (metan) oraz ogień otrzymały pionowe siły unoszenia na GPU.
* **Samozapłon (Flame Fronts):** Cząstka metanu ulega samozapłonowi, jeśli wyczuje wysoki pionowy ciąg gorącego powietrza na siatce pomocniczej MPM. Płomień rośnie, rozszerza się (wybuchowe ujemne ciśnienie), po czym wypala się w ciemnoszary dym i ulega rozproszeniu.
* **Pędzel zapłonu:** Integracja zapalnika pędzlem (`eraseActive == 2u`) bezpośrednio na cząstkach MPM.

### D. Dynamiczna i Szczelna Voxelizacja Krawędzi `Status: Gotowe`
* Wprowadzono bufor `mpm_solid` ($128 \times 128$ floats) na GPU.
* Każdy brzegowy segment XPBD (flaga `0x100`) jest w każdym podkroku fizyki rasteryzowany do `mpm_solid`.
* Silnik rekonstruuje normalną skosu bezpośrednio z gradientu bariery, dzięki czemu płyn ślizga się gładko i szczelnie po płaskich krawędziach dynamicznych trójkątów skały.

### E. Narzędzia Deweloperskie (DevTools & Testy) `Status: Częściowo`
* `SimParams.ts` jest rejestrem metadanych suwaków UI (`SIM_PARAMS`), z którego DevTools generuje panel dynamicznie według kategorii.
* Wprowadzono suwaki `mpmBulkModulus` (sztywność/sprężystość wody), `mpmDamping` (lepkość) oraz `mpmGamma` wpływające na spawnowanie cząstek z pędzla.
* Dodano przyciski wybiórczego uruchamiania ("Uruchom") pojedynczych testów w `TestView.vue`.
* **Dług do spłaty — „jedno źródło prawdy" jest celem, nie stanem:**
  * `mpmBulkModulus` jest przekazywany hackiem przez `(window as any).mpmBulkModulus` (`DevTools.vue`), a nie przez uniform `SimulationParams`.
  * W `mpm.wgsl` zostaje sporo zaszytych stałych (siły pływalności 15/38, próg wypalenia ognia 0.08, ujemne ciśnienie ognia), które docelowo powinny trafić do `SimParams` + uniform.

---

## 3. Szczegółowy Plan Kolejnych Faz (To co zostało do zrobienia)

### Faza 1: Wizualny Shader Płynów (Screen-Space Fluid Metaballs)
*   **Opis:** Rysowanie wody jako kółek utrudnia feeling cieczy. Zaimplementujemy dwufazowy shader SSF. Pierwszy pass renderuje cząstki jako miękkie, rozmyte radialnie mapy gęstości do tekstury offscreen. Drugi pass (progowanie) rysuje piksel jako wodę tylko wtedy, gdy skumulowana gęstość przekracza próg (np. $0.5$). Wektory normalne zrekonstruujemy z gradientu gęstości, co da piękny efekt refrakcji (załamania światła tła kopalni) i odbić Fresnela.
*   **Trudność:** `Medium`
*   **Podejście:** Dedykowany pipeline fragment shader w `Renderer.ts`.

### Faza 2: Dwukierunkowy Hydrodynamiczny Coupling (MPM -> XPBD) `Status: Częściowo zaczęte`
*   **Opis:** Płynąca rzeka wody lub fala uderzeniowa eksplozji gazu musi fizycznie oddziaływać na konstrukcje XPBD – np. zrywać mosty liny, popychać podpory i przesuwać luźne odłamki skał.
*   **Trudność:** `Medium` / `Hard`
*   **Stan:** Istnieje shader `coupled_collision` (`coupling.wgsl`), który dopisuje impulsy do `xpbd_forces`, oraz odpowiadający mu pipeline (`Physics.ts`). **NIE jest jednak dispatch'owany** w pętli `step()` — czyli kod jest napisany, ale niewpięty. Świadoma decyzja: zostawiamy nietknięty do czasu, aż zdecydujemy, czy dwukierunkowy coupling jest potrzebny.
*   **Podejście:** Podczas projekcji prędkości w `mpm_grid_solve`, siłę reakcji wynikającą z kolizji płynu z barierą `mpm_solid` będziemy rozdzielać i zapisywać jako impulsy siły bezpośrednio do bufora `xpbd_forces` wierzchołków $A$ i $B$ danego segmentu (liniowa interpolacja na krawędzi).

### Faza 3: Elastoplastyczne Błoto i Gruz (Granular MPM)
*   **Opis:** Wprowadzenie nowej mechaniki sypkiej/plastycznej skały (zgodnie z Roadmap 1.F - osuwiska błotne i re-solidyfikacja).
*   **Trudność:** `Hard`
*   **Podejście:** Implementacja plastyczności Drucker-Pragera lub prostego strain-clippingu na tensorze deformacji dla cząstek błota/piasku (`type_mat == 4u`). Cząstki te zachowują się jak ciało stałe (trzymają kształt), dopóki naprężenia nie przekroczą granicy plastyczności (Yield Stress), po czym płyną jak ciecz, a po zatrzymaniu ponownie zastygają.

### Faza 4: Optymalizacja Buforów (Buffer Splitting & Sleeping)
*   **Opis:** Utrzymanie stabilnych 60 FPS przy ekstremalnych rozdzielczościach piaskownicy.
*   **Trudność:** `Medium`
*   **Podejście:** Dynamiczne uśpienie (sleeping) cząstek MPM, które spoczywają na dnie kopalni, wykluczając je z kosztownych transferów pędu, oraz podział buforów (Buffer Splitting) w celu minimalizacji transferów VRAM.

### Faza 5: Podbicie rozdzielczości MPM (zrobić porządnie) `Status: Do zrobienia`
*   **Opis:** `MPM_GRID_RES` = 128 (~0.8 m/komórkę) jest gruba; chcemy ostrzejszych, lepiej zlewających się płynów.
*   **Trudność:** `Medium`
*   **Dlaczego nie wystarczy zmienić jednej stałej:** człon ciśnienia P2G skaluje się jak `invDx²`, więc samo połowienie `dx` zwiększa siły 4× → „gotowanie". Trzeba jednocześnie:
    1. Zagęścić spawn z pędzla (`WaterBrushTool`/`GasBrushTool`) do ~`dx/2`, by utrzymać ≥4 cząstki na komórkę.
    2. Dostroić CFL — zwiększyć `substeps` (mniejszy pod-`dt`) tak, by `dt < dx / sqrt(bulkModulus)`.
    3. Zaktualizować ręcznie rozmiary tablic `mpm_grid`/`mpm_solid` w `helpers.wgsl` do nowego `MPM_GRID_RES²` (asercja w `Physics.ts` przypilnuje zgodności; rozmiar bufora liczy się sam).
*   **Walidacja:** kropla wody w żywej apce ma się zlewać i spływać bez jittera (nie tylko przechodzić test free-fall).

---

## 4. Jak pracujemy (zasady projektu)

* **Architektura jest ustalona:** czysty Lagrangian — **XPBD** (ciała stałe/miękkie) + **MPM** (woda, gaz, ogień, w przyszłości błoto/granulaty). Nie wracamy do siatek Eulerian/MAC ani do „unified".
* **Pakiet i runtime: `bun`** (nie npm/pnpm). Dev: `bun run dev`; typy: `bun run typecheck`; format: `bun run format`.
* **Struktury GPU są generowane.** Źródłem prawdy jest `src/schema/gpu.ts`; po każdej zmianie uruchom `bun run generate` (emituje `Codec.ts`, `Schema.ts`, `structs.wgsl`). Nie edytuj tych plików ręcznie.
* **`helpers.wgsl` jest ręczny** (poza generatorem) i zawiera strukturę `PhysicsData`. Rozmiary tablic `mpm_grid` i `mpm_solid` to stałe kompilacji i **muszą** równać się `MPM_GRID_RES²` — po zmianie rozdzielczości zaktualizuj je ręcznie. `Physics.ts` weryfikuje zgodność asercją przy starcie, a rozmiar bufora `physicsDataBuffer` jest wyliczany z `MPM_GRID_RES` (bez magic numbers).
* **Parametry strojenia → `SimParams.ts`** (`SIM_PARAMS`) to docelowo jedyne źródło; dążymy do wyeliminowania zaszytych stałych w WGSL (patrz dług w sekcji 2.E).
* **Weryfikacja zmian płynów odbywa się w żywej aplikacji** (`bun run dev`), nie tylko w testach syntetycznych — testy mas/zachowania nie wyłapują regresji feelingu i stabilności.
