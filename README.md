Narzędzie do automatycznej generacji struktur WGSL oraz binarnego kodeka na podstawie schematu `arktype` to potężny atut. Rozwiązuje ono jeden z najtrudniejszych problemów w WebGPU – dopasowanie wyrównania pamięci (memory alignment/padding) między procesorem a układem graficznym.

Poniżej znajduje się kompletny, strukturalny **Roadmap projektu "Symulator Kopalni" na WebGPU**. Dokument ten zbiera dotychczasowe ustalenia i dzieli pracę na logiczne, niezależne etapy.

---

# Roadmap: WebGPU Mine Simulator Physics Engine

Niniejszy dokument opisuje architekturę oraz plan rozwoju wielofizycznego silnika obliczeniowego na WebGPU, zorientowanego na symulację kopalni (fizyka skał, przepływy płynów, wentylacja gazów).

## 1. Architektura Systemu (Wysoki Poziom)

Silnik działa w oparciu o zunifikowaną pętlę obliczeniową (Compute Pipelines), gdzie dane pomiędzy systemami sypkimi, siatkowymi i strukturalnymi przekazywane są bezpośrednio w pamięci GPU (VRAM), minimalizując transfery GPU-CPU.

```
+-----------------------------------------------------------------+
|                         WebGPU VRAM                             |
|                                                                 |
|   +-------------------+    Rasteryzacja    +----------------+   |
|   |    Teren (XPBD)   |───────────────────►|  Siatka Stanu  |   |
|   |  - Skały, podpory |                    |  - Przeszkody  |   |
|   +-------------------+                    |  - Permeability|   |
|             ▲                              +----------------+   |
|             │                                      │            |
|             │ (Siła hydrodynamiczna)               │            |
|             │                                      ▼            |
|   +───────────────────+                    +────────────────+   |
|   |    Cząstki MPM    |                    | MAC Woda & Gaz |   |
|   |  - Lokalne efekty |                    | - Przepływy    |   |
|   +-------------------+                    +----------------+   |
+-----------------------------------------------------------------+
```

---

## 2. Fazy Rozwoju Silnika

### Faza 1: Rozbudowa XPBD pod Teren (Elastoplastyczność i Zniszczenia)
**Cel:** Przekształcenie obecnego systemu cząstek i więzów sprężystych w stabilny fizycznie model skały, węgla oraz konstrukcji wsporczych.

1.  **Rozszerzenie schematu `Constraint`:**
    *   Dodanie pól dla plastyczności (wykorzystanie wolnych obszarów lub rozbudowa schematu).
2.  **Implementacja Plastyczności w `solveConstraints` (WGSL):**
    *   Modyfikacja długości spoczynkowej `restValue` w locie, gdy odkształcenie przekroczy próg plastyczności (efekt wgniecenia/deformacji ziemi).
3.  **Mechanizm Zawałów (Shatter & Cave-ins):**
    *   Deaktywacja więzów po przekroczeniu `breakThreshold` (`idxA = -1`).
    *   Grawitacyjny opad oderwanych cząstek terenu jako luźnego gruzu (obsługiwane przez istniejące kolizje cząstka-cząstka w `solveParticleCollisions`).
4.  **Wdrożenie komend interakcji (`ConstraintCommand`):**
    *   Wykorzystanie binarnego kodeka do usuwania więzów na żywo (drążenie tuneli/kopanie).

---

### Faza 2: Integracja Makro-Wody (MAC Water Grid)
**Cel:** Dodanie wydajnego systemu symulacji płynu na siatce (Eulerian Grid) do obsługi zalewania korytarzy kopalni na dużą skalę.

1.  **Wprowadzenie Siatki Obliczeniowej (Grid Buffer):**
    *   Zdefiniowanie struktury komórek siatki (ciśnienie, prędkości na ścianach komórek - MAC grid).
2.  **SDF voxelization z XPBD do Siatki:**
    *   Compute shader przenoszący pozycje i promienie cząstek terenu (XPBD) na siatkę jako wartości przeszkód (SDF/Solid boundaries).
3.  **Potok solvera wody (Compute Pipelines):**
    *   Adwekcja mas wody.
    *   Solver ciśnienia (Jacobi/Poisson) zaimplementowany z użyciem **Workgroup Shared Memory** w celu drastycznego ograniczenia odczytów z VRAM.
    *   Korekcja prędkości wody na granicach z korytarzami.

---

### Faza 3: Kopalniana Siatka Gazowa ($CO$ / $CH_4$)
**Cel:** Implementacja symulacji aerodynamiki i wentylacji kopalni (lekkiego, wybuchowego metanu oraz ciężkiego tlenku węgla).

1.  **Rozbudowa Siatki o Stany Gazowe:**
    *   Dodanie buforów gęstości dla Metanu ($CH_4$) i Tlenku Węgla ($CO$).
2.  **Implementacja Sił Wyporu (Buoyancy) i Wentylacji:**
    *   Gazy unoszą się (metan pod stropem) lub opadają w zależności od gęstości powietrza.
    *   Wprowadzenie punktowych wektorów prędkości (wentylatory kopalniane) wymuszających przepływ gazów przez tunele.
3.  **Detonacja Metanu (Combustion):**
    *   Detekcja stężenia $CH_4$. Po przekroczeniu progu wybuchowości i kontakcie z bodźcem (np. iskra) – aplikowanie fali uderzeniowej (impulsów siły) do okolicznych cząstek terenu XPBD.

---

### Faza 4: Przepuszczalność i Przepływy (Hydrogeologia)
**Cel:** Połączenie systemów wody i terenu poprzez dynamiczną filtrację w strukturach porowatych.

1.  **Zmapowanie Permeability (Przepuszczalności):**
    *   Wykorzystanie parametrów cząstek terenu do określenia współczynnika filtracji wody dla danego typu skały (np. piaskowiec vs ił).
2.  **Seepage Shader (Przesączanie):**
    *   Obliczenie ciśnienia wody w strukturze terenu i powolne generowanie źródeł wody (inflow) na siatce korytarzy w miejscach, gdzie tunele stykają się z wilgotną skałą.

---

## 3. Schemat Przepływu Danych w Ramce (Frame Loop)

```
┌────────────────────────────────────────────────────────┐
│ CPU: Wyślij zakodowane binarnie komendy (kopanie itp.)  │
└──────────────────────────┬─────────────────────────────┘
                           ▼
┌────────────────────────────────────────────────────────┐
│ GPU: processCommands (Aplikacja zmian w XPBD)          │
└──────────────────────────┬─────────────────────────────┘
                           ▼
┌────────────────────────────────────────────────────────┐
│ GPU: integrate & solveConstraints (Fizyka terenu)       │
└──────────────────────────┬─────────────────────────────┘
                           ▼
┌────────────────────────────────────────────────────────┐
│ GPU: Rasterize Terrain to Grid (Wytworzenie SDF)       │
└──────────────────────────┬─────────────────────────────┘
                           ▼
┌────────────────────────────────────────────────────────┐
│ GPU: Solve MAC Water & Gas Pipelines (Płyny i gazy)    │
└──────────────────────────┬─────────────────────────────┘
                           ▼
┌────────────────────────────────────────────────────────┐
│ GPU: processQueries (Odczyt danych dla logiki gry)     │
└────────────────────────────────────────────────────────┘
```

---

Możemy zatwierdzić ten dokument jako bazę. Proponuję, abyśmy w następnym kroku przeszli do **Fazy 1**, czyli rozpisania zmian w schemacie `Constraint` pod elastoplastyczność i zaplanowania implementacji plastyczności w WGSL. Co o tym sądzisz?
