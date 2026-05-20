# Analiza Wydajnościowa i Skalowanie Świata: "Salina"

Niniejszy dokument przedstawia kalkulację matematyczną oraz szacunki wydajnościowe silnika WebGPU przy założeniu skali fizycznej **1 unit = 1 m²** ($1\text{ cell} = 1\text{ m}^2$ lub $0.25\text{ m}^2$). Celem jest określenie maksymalnego obszaru gry (szerokość vs głębokość), jaki silnik może stabilnie zasymulować przy zachowaniu 60 FPS.

---

## 1. Warianty Rozmiaru Kopalni (Scenariusze)

Porównanie trzech profili wielkości kopalni pod kątem symulacji zunifikowanej siatki `GridCell` ($64\text{ B}$ na komórkę):

| Parametr | Profil A (Zbalansowany) | Profil B (Wielki Tycoon) | Profil C (Gigant - jak na schemacie) |
| :--- | :--- | :--- | :--- |
| **Wymiary Świata (m)** | $256\text{ m} \times 512\text{ m}$ | $512\text{ m} \times 1024\text{ m}$ | $512\text{ m} \times 2048\text{ m}$ |
| **Rozdzielczość siatki** | $1\text{ m}$ ($1\text{ cell} = 1\text{ m}^2$) | $1\text{ m}$ ($1\text{ cell} = 1\text{ m}^2$) | $1\text{ m}$ ($1\text{ cell} = 1\text{ m}^2$) |
| **Liczba komórek** | $131\,072$ ($131\text{k}$) | $524\,288$ ($524\text{k}$) | $1\,048\,576$ ($1\text{M}$) |
| **Siatka dyspozycji GPU** | $16 \times 32$ workgroups | $32 \times 64$ workgroups | $32 \times 128$ workgroups |
| **Zużycie VRAM (Siatka)** | $8.39\text{ MB}$ | $33.55\text{ MB}$ | **$67.11\text{ MB}$** |

*Wnioski:* Pod kątem samego zużycia pamięci VRAM dla siatki, nawet największy profil (C) wymagający zaledwie **$134\text{ MB}$** (dla buforów A i B przy ping-pongu) jest **niezwykle lekki** dla nowoczesnych układów graficznych (zarówno dedykowanych, jak i zintegrowanych w laptopach/telefonach, które bez problemu alokują do 1-2 GB VRAM).

---

## 2. Prawdziwe Wąskie Gardło: Przepustowość Pamięci (Memory Bandwidth)

Podczas gdy pojemność VRAM nie stanowi problemu, wąskim gardłem w symulacjach płynów i gazów na siatce Euleriana jest **przepustowość pamięci** (odczyt/zapis) podczas iteracyjnego rozwiązywania równania Poissona dla ciśnienia (metoda Jacobiego).

### Analiza matematyczna dla Profilu C ($1\text{M}$ komórek):
1. **Krok Solvera Ciśnienia:** Wymaga od 40 do 80 iteracji na klatkę.
2. **Transfer na jedną iterację (gdybyśmy przesyłali całą strukturę `GridCell`):**
   $$\text{Read } 64\text{ B} + \text{Write } 64\text{ B} = 128\text{ B za komórkę}$$
   $$1\,048\,576 \times 128\text{ B} \approx 134\text{ MB na iterację}$$
3. **Transfer przy 50 iteracjach na klatkę (przy 60 FPS):**
   $$134\text{ MB} \times 50 \times 60\text{ FPS} \approx 402\text{ GB/s}$$

*Ocena:* $402\text{ GB/s}$ przekracza maksymalną przepustowość kart zintegrowanych (zwykle ok. $50\text{-}80\text{ GB/s}$) oraz tańszych kart dedykowanych. Spowodowałoby to spadek wydajności.

---

## 3. Strategie Optymalizacji (Jak bez problemu uciągnąć Profil C)

### A. Dekompozycja Buforów (Buffer Splitting) — `Status: Easy`
Zamiast wykonywać iteracje na pełnej strukturze `GridCell` ($64\text{ B}$), wydzielamy dane solvera ciśnienia do dedykowanego, lekkiego bufora jednokanałowego (tylko `pressure` i `divergence` -> $2 \times 4\text{ B} = 8\text{ B}$ per cell):
*   **Ograniczenie transferu:** Zamiast $128\text{ B}$ na komórkę na iterację, przesyłamy tylko $16\text{ B}$ (odczyt ciśnień sąsiadów + dywergencji, zapis nowego ciśnienia).
*   **Wynik przepustowości dla Profilu C przy 50 iteracjach:**
    $$16\text{ B} \times 1\,048\,576 \times 50 \times 60\text{ FPS} \approx 50.3\text{ GB/s}$$
    Jest to wartość w pełni osiągalna na zintegrowanych układach Apple Silicon M-series, Intel Xe oraz AMD Radeon iGPU.

### B. Level of Detail (LOD) & Dormancy (Uśpienie) — `Status: Medium`
Jak widać na Twoim schemacie kopalni, większość korytarzy i nienaruszonej skały (szare strefy) jest statyczna i nie dzieje się tam nic dynamicznego. 
*   **Dynamiczna aktywacja:** Symulujemy fizykę (parowanie, przepływ wody, ruch gazu) **tylko** w komórkach korytarzy, które graniczą z aktywnymi źródłami/przepływami.
*   **Uśpienie (Sleeping):** Jeśli gęstość gazu/wody w danym sektorze kopalni ustabilizowała się, a prędkość dąży do zera, oznaczamy ten region jako uśpiony i wykluczamy go z kosztownych obliczeń solvera ciśnienia.

### C. Skalowanie Cząstek (XPBD & MPM)
*   **XPBD (Teren):** $512 \times 2048\text{ m}$ kopalnia nie musi mieć wszędzie cząstek fizycznych. Cząstki generujemy tylko wokół wykopanych korytarzy (tworząc elastyczną powłokę stropu/ociosów kopalni), reszta głębokiej skały może pozostać tanim, statycznym SDF.
*   **MPM (Woda):** Limit $30\,000$ cząstek MPM pozwala na swobodne wypełnienie dynamiczną, wzburzoną wodą obszaru o powierzchni ok. $7500\text{ m}^2$ (np. zalanie jednego dużego poziomu kopalni na raz). Gdy woda opadnie i uspokoi się, możemy zamienić ją w statyczny płyn na siatce (MAC Grid), odzyskując cząstki MPM do nowych dynamicznych wycieków.

---

## Podsumowanie
Przyjmując skalę **1 unit = 1 m²**, możemy bez problemu zasymulować wielką kopalnię o wymiarach **$512\text{ m}$ szerokości i $2048\text{ m}$ głębokości** (Profil C). Kluczem do stabilnych 60 FPS jest wydzielenie danych solvera ciśnienia do osobnego, lekkiego bufora i uśpienie nieaktywnych partii kopalni.