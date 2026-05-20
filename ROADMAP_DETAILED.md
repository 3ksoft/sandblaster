# Szczegółowy Plan Rozwoju i Analiza Techniczna: "Salina"

Ten dokument zawiera analizę architektoniczną wyznaczonych celów rozwojowych projektu, wraz z przyporządkowaniem poziomu trudności dla każdego podpunktu.

---

## 1. Teren (Fizyka skał, mesh i parametry)

### A. Aktualizacja i nadpisywanie symulacji terenu
*   **Opis:** Aktualnie modyfikacja maski terenu brushem wymusza przebudowę (remeshing) i resetuje stan dynamiczny fizyki. Należy połączyć modyfikację maski z dynamicznym dopasowywaniem istniejących cząstek XPBD.
*   **Trudność:** `Medium`
*   **Podejście:** Zamiast niszczyć całą kopalnię, modyfikuj lokalnie tylko cząstki w promieniu brusha (np. deaktywuj cząstki przy kopaniu, twórz nowe i łącz więzami przy dodawaniu skały).

### B. Pękanie i dostrojenie constraints
*   **Opis:** Teren musi ulegać realistycznym zawałom (breakThreshold) przy przekroczeniu naprężeń.
*   **Trudność:** `Easy` / `Medium`
*   **Podejście:** Modyfikacja parametru `breakThreshold` i deaktywacja więzów odkształconych sprężyście/plastycznie w `solveConstraints`.

### C. Kolizje wewnętrzne wygiętego terenu
*   **Opis:** Dwa zdeformowane fragmenty terenu powinny kolidować ze sobą (np. strop uderzający o spąg).
*   **Trudność:** `Hard`
*   **Podejście:** Wymaga sprawnego algorytmu kolizji krawędziowych (Edge-Edge lub Particle-Edge) zoptymalizowanego na GPU w compute shaderze (np. `solveEdgeCollisions`), który obecnie jest wyłączony z racji narzutu $O(N \times C)$.

### D. Lepsza triangulacja (alternating pattern)
*   **Opis:** Unikanie jednolitego kierunku cięcia trójkątów, co powoduje asymetrię deformacji (sztywność ukośną).
*   **Trudność:** `Medium`
*   **Podejście:** Zmiana algorytmu generowania siatki w `Mesh.ts` (na poziomie Delaunaya lub ręczne indeksowanie) tak, aby naprzemiennie obracać przekątne w rzędach.

### E. Adaptatywny rozmiar trójkątów (Adaptive Remeshing)
*   **Opis:** Zagęszczanie siatki tylko w miejscach narażonych na deformację (stropy, krawędzie tuneli) i upraszczanie jej w głębi nienaruszonej skały.
*   **Trudność:** `Hard`
*   **Podejście:** Wykorzystanie quadtree/octree na CPU lub algorytmu decymacji siatki przed triangulacją Delaunaya.

### F. Izolowane wyspy skał -> MPM Rubble -> Re-solidyfikacja
*   **Opis:** Odłamki skał o małym rozmiarze powinny zamieniać się w cząstki sypkie (błoto/gruz MPM), opadać grawitacyjnie, a po zatrzymaniu (velocity ~= 0) wtapiać się z powrotem w statyczną strukturę terenu.
*   **Trudność:** `Hard`
*   **Podejście:** Detekcja spójności grafu na CPU/GPU. Gdy grupa cząstek jest odcięta od zakotwiczenia, usuń jej cząstki XPBD i zespawnuj cząstki MPM o tej samej masie. Po zatrzymaniu MPM, narysuj je na masce terenu (canvas) i przebuduj siatkę.

### G. Parametry terenu (zasolenie, przepuszczalność, twardość, wilgotność, temp)
*   **Opis:** Dodanie warstw danych do siatki terenu wpływającej na fizykę.
*   **Trudność:** `Medium`
*   **Podejście:** Rozszerzenie struktury `Particle` i siatki SDF o dodatkowe atrybuty przesyłane do shaderów (np. zasolenie wpływające na prędkość rozpuszczania w kontakcie z wodą).

---

## 2. Woda (Fluid Dynamics)

### A. Dodanie kolizji wody z terenem
*   **Opis:** Woda (zarówno MAC Grid, jak i MPM) musi reagować na deformujący się teren XPBD.
*   **Trudność:** `Medium` / `Hard`
*   **Podejście:** Dynamiczne przenoszenie pozycji cząstek terenu XPBD do siatki barier (SDF Solid Boundaries) wykorzystywanej przez solvery płynów w każdym kroku czasowym.

### B. Naprawa eksplozji energii (MPM / Border)
*   **Opis:** Woda eksplodowała przy kontakcie z krawędziami planszy.
*   **Trudność:** `Easy` (Właśnie wdrożone!)
*   **Rozwiązanie:** Dodanie clampowania pozycji cząstek MPM w shaderze `mpm.wgsl` przed wyliczaniem wag interpolacyjnych B-spline oraz dodanie twardych odbić na granicach domeny.

### C. Zachowanie masy wody (Water Conservation)
*   **Opis:** Woda nie może znikać ani bezpodstawnie powielać się przy przepływach przez ciasne tunele.
*   **Trudność:** `Medium`
*   **Podejście:** Kalibracja współczynnika sztucznej ściśliwości (bulk modulus) oraz upewnienie się, że warunki brzegowe Dirichleta/Neumanna poprawnie radzą sobie ze skrajnymi ciśnieniami.

### D. Temperatura wody i zmienne buoyancy
*   **Opis:** Ciepła woda unosi się, zimna opada (oraz paruje przy skrajnych temperaturach).
*   **Trudność:** `Medium`
*   **Podejście:** Dodanie pola temperatury do siatki wody / cząstek MPM i aplikacja wektorów siły wyporu w shaderze.

### E. Przemiany fazowe (Para <-> Woda <-> Lód)
*   **Opis:** Ciepło zamienia wodę w parę (gaz), zimno zamienia ją w stałą strukturę (lód) blokującą przepływ.
*   **Trudność:** `Hard`
*   **Podejście:** Transfer stanu skupienia. Woda o temp < 0°C staje się fizyczną barierą (SDF / cząstka statyczna). Para o temp < punkt rosy skrapla się z powrotem do wody.

### F. Integracja z systemem gazów
*   **Opis:** Wypychanie gazów przez wodę zalewającą tunele.
*   **Trudność:** `Medium` / `Hard`
*   **Podejście:** Sprzężenie dwukierunkowe siatki wody i siatki gazu – komórka zajęta przez wodę (wysoka gęstość) generuje wysokie ciśnienie/blokadę dla adwekcji gazu.

---

## 3. Gazy (Aerodynamika i wentylacja)

### A. Emitery i absorbery gazu jako Game Objects
*   **Opis:** Możliwość stawiania wentylatorów (wymuszony wektor przepływu), rur odsysających (absorberów) oraz naturalnych szczelin emitujących metan ($CH_4$).
*   **Trudność:** `Medium`
*   **Podejście:** Przekazywanie współrzędnych i siły emiterów w buforze `GasParams` na GPU i aplikowanie ich bezpośrednio w kroku `updateState` / `applyForces` gazu.

### B. Długotrwała akumulacja gazu
*   **Opis:** Upewnienie się, że zamknięte obszary bez wentylacji gromadzą gaz w nieskończoność bez błędów przepełnienia numerycznego.
*   **Trudność:** `Easy`
*   **Podejście:** Odpowiednie zlimitowanie maksymalnej gęstości w shaderze adwekcji gazu.

---

## 4. Pełna termodynamika (Zamknięte pudełko)

*   **Opis:** Zamknięta kopalnia jako kompletny ekosystem termodynamiczny: spalanie metanu zużywa tlen ($O_2$), generuje ciepło, parę wodną ($H_2O$) i dwutlenek węgla ($CO_2$), co podnosi ciśnienie, paruje wodę i tworzy ciąg powietrza.
*   **Trudność:** `Hard`
*   **Podejście:** Wszystkie te systemy (MPM, MAC, Gas) muszą współdzielić wspólne bufory siatki stanów środowiska i przekazywać sobie wzajemnie energię oraz masy substancji.

---

## 5. Sufit otwarty (Open Sky System)

*   **Opis:** Górna krawędź planszy pozwala na swobodne ulatnianie się gazów do atmosfery i opady deszczu.
*   **Trudność:** `Medium`
*   **Podejście:** Zmiana warunków brzegowych na górnej granicy siatki z zamkniętych (no-slip/Neumann) na otwarte (Dirichlet free boundary).