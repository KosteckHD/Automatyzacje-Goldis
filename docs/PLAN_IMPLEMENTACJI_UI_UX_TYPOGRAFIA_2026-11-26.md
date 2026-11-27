# Plan implementacji UI, UX, przepływów i typografii Goldis

Data: 26 listopada 2026 r.  
Status: **wdrożenie i walidacja syntetyczna wykonane 26 listopada 2026 r.; odbiór produkcyjny i badania z użytkownikami pozostają otwarte**.

## 1. Cel, źródła i ograniczenia oceny

Ułatwić pracownikowi wykonanie codziennego zadania: znaleźć sprawę, uruchomić właściwy zakres sprawdzania OC, rozwiązać wyjątek, odebrać wynik i skontaktować się z firmą. Menedżer ma łatwo przydzielić firmy i zarządzać zespołem, a administrator — szybko rozpoznać awarie i ich skutki. Zachować istniejącą tożsamość Goldis, funkcje, role i zabezpieczenia.

Podstawą jest przegląd aktualnych komponentów i CSS w `apps/web`, obserwacja niezalogowanych ekranów logowania i odzyskiwania oraz zrzuty syntetyczne z 22 listopada. Ekrany chronione nie były w tej sesji oglądane na zalogowanej aplikacji. Zrzuty i wcześniejsze raporty są dowodem historycznym, nie gwarancją obecnego wyglądu ani aktualnego działania usług. Przed implementacją każdej karty potwierdzić problem na bieżącym buildzie. [Ocena 22 listopada](OCENA_UI_UX_DZIALANIE_2026-11-22.md), [raport weryfikacji](RAPORT_UI_UX_2026-11-22.md), [wcześniejszy plan](PLAN_IMPLEMENTACJI_UI_UX_2026-11-09.md).

Priorytety: **P1** — ryzyko błędnej decyzji lub istotna przeszkoda w głównym procesie; **P2** — czytelność, dostępność i przepływ codziennej pracy; **P3** — dopracowanie, wykonać w ramach odpowiedniej karty. Są to priorytety produktu, a nie ocena bezpieczeństwa.

## 2. Zasady realizacji

- Nie zmieniać reguł wyboru firm, uprawnień, zakresów danych, historii, audytu, eksportu, zabezpieczeń operacji, idempotencji, kontroli rewizji i sposobu działania integracji tylko po to, by uprościć UI. Zmiana zachowania wymaga osobnego rozpoznania kontraktu i testów.
- Nie usuwać etapów OC ani możliwości powrotu do wcześniej zapisanej pracy. Stany i komunikaty muszą odzwierciedlać dane z API; nie wnioskować o sukcesie przed potwierdzeniem serwera.
- Każdą kartę realizować na istniejącym stanie repozytorium; zachować zastane zmiany. Zweryfikować reguły kaskady i specyficzność przed usuwaniem starszego CSS. Nie usuwać kodu wyłącznie na podstawie nazwy `legacy`.
- Komunikaty i nazwy są propozycjami UX. Zachować znaczenie biznesowe; miejsca wymagające decyzji właściciela produktu są oznaczone w rozdziale 8.
- Dostępność i responsywność projektować razem ze zmianą: semantyka, nazwy kontrolek, fokus, klawiatura, komunikaty statusu, powiększenie tekstu, długie dane oraz stany ładowania, błędu, pusty i braku uprawnień.

## 3. Audyt spójności czcionek

### Stan w kodzie

`apps/web/app/layout.tsx` ładuje lokalne **Hanken Grotesk** (`--font-body`, 100–900), **Newsreader** (`--font-display`, 300–700) i **IBM Plex Mono** (`--font-data`, tylko 400). `styles/theme.css` ustawia Hanken jako rodzinę domyślną, bazowy rozmiar 15 px, interlinię 1.55 i `font-synthesis: none`. Zmienne są też deklarowane awaryjnie w `styles/tokens.css`; o faktycznej wartości rozstrzyga kaskada, a lokalne fonty Next są przypięte klasami do `body`.

Starsze style w `globals.css` i `admin.css` nadal zawierają deklaracje Aptos Display, Segoe UI, Georgia i Consolas. Część późniejszych reguł `theme.css`, `light-theme.css`, `legacy-platform-frame.css` oraz CSS modułów nadpisuje te deklaracje. **Nie należy uznać wszystkich wystąpień za widoczne błędy bez sprawdzenia computed styles.** Różnice wag i rozmiarów również wynikają z kilku warstw. Mono jest ładowany wyłącznie w wadze 400, a w kodzie występują żądania wagi 500; przy `font-synthesis: none` trzeba sprawdzić rzeczywiste odwzorowanie i dobrać dostępny plik lub wagę 400. Newsreader ma zadeklarowany tylko styl normalny — sprawdzić wizualnie elementy `<em>` i nie zakładać, że mają prawdziwą kursywę.

### Mapa ekranów do kontroli typografii

| Obszar / ekrany | Dowód w kodzie lub zrzucie | Kierunek i kontrola po wdrożeniu |
|---|---|---|
| Logowanie, reset, potwierdzenie adresu | `page.tsx`, `auth-recovery.css`, `theme.css`; wizualnie logowanie i odzyskiwanie mają różne proporcje i charakter nagłówka | Jedna rodzina nagłówków formularzy i ta sama skala etykiet, błędów i linków; dekoracyjny Newsreader może pozostać w części wizerunkowej. |
| Przegląd, katalog, nawigacja | `dashboard/dashboard.css`, `leads/leads.css`, `gold-toolbar.css` | Hanken dla operacyjnych H1, nawigacji i kart; porównać wagi, rozmiar etykiet i liczników, także po zwinięciu menu. |
| OC: osiem etapów, import, zgłoszenie i wynik | `automation.css` deklaruje m.in. Newsreader w nagłówkach i później nadpisuje je Hanken; starsze reguły w `globals.css` | Sprawdzić computed style wszystkich ośmiu kroków. Jednolity H1/H2, etykiety kroków i tabel; unikać drobnego tekstu i nadmiernego rozstrzelenia liter. |
| Moje firmy, pula, szczegóły, przydział | `leads/leads.css`, `leads/platform-pages.css`, `light-theme.css` | Spójne nazwy firm, dane kontaktowe, liczby i statusy; porównać tabelę desktop i karty mobilne. |
| Historia importów, zadań i wyników | `history.css`, `HistoryList.tsx` | Taka sama hierarchia tytułu, nazwy pliku, daty, statusu i akcji w trzech wariantach; ID jako dane techniczne. |
| Porównywarka: analiza, wynik, słownik, historia | `workspace.module.css`: m.in. sekcyjne H2 z Newsreader, małe opisy i nagłówki tabel; wynik używa Mono | Ujednolicić nagłówki sekcji z innymi narzędziami; zwiększyć mały tekst tabel i formularzy; wartości liczbowe wyrównać tabularnie. |
| Weryfikacja korekt i konfliktów | `review.css`, `ReviewPage.tsx` | Porównać tytuł, karty decyzji, metadane i filtry z historią i OC; techniczne ID nie mogą dominować. |
| Powiadomienia, pracownicy, dostępy i raporty | `platform-pages.css`, `team.css`, `access.css`, `reports.css`, `light-theme.css` | Jeden styl H1/H2, etykiet, liczników, tabel i pustych stanów; sprawdzić długie nazwy i liczby. |
| Audyt, administracja, konto | `admin.css`, `theme.css`, `light-theme.css`, `history.css`; zachowane deklaracje Aptos/Segoe/Consolas i bardzo małe wartości `rem` | Zmierzyć rzeczywiście zastosowany font w nagłówkach, przyciskach, tabelach, filtrach i wskaźnikach. Ujednolicić ze wspólnym systemem; zachować czytelność dużej liczby danych. |
| Stany wspólne: brak sesji, brak dostępu, błąd, dialogi, ładowanie | `SessionRequired.tsx`, `error.tsx`, dialogi i komponenty ekranów | Sprawdzić hierarchię tytułu, treści, przycisku, powiększenie tekstu i wyróżnienie fokusu. |

### Proponowany kontrakt typografii

1. **Hanken Grotesk** — tekst użytkowy, formularze, przyciski, nawigacja, tabele i nagłówki operacyjne. **Newsreader** — wyłącznie wybrane nagłówki wizerunkowe, np. boczna część wejścia; nie zmieniać fontu operacyjnego H2 między sąsiednimi narzędziami. **IBM Plex Mono 400** — identyfikatory, kody i dane techniczne, nie całe akapity ani podstawowe etykiety.
2. Zdefiniować tokeny semantyczne: treść bazowa, treść pomocnicza, etykieta pola, przycisk, nagłówek tabeli, H1/H2/H3 oraz duża wartość. Punkt wyjścia do oceny: tekst podstawowy 15–16 px, tekst pomocniczy zwykle co najmniej 13–14 px; nie traktować tego jako automatycznej gwarancji dostępności. Dopuszczać mniejsze wyłącznie drugorzędne ozdobniki, nie dane niezbędne do działania.
3. Ujednolicić line-height, wagi i odstępy liter, zachować naturalny zapis języka polskiego. Nie polegać wyłącznie na wersalikach i dużym letter-spacing jako oznaczeniu hierarchii. Daty, liczby i kwoty wyrównywać `font-variant-numeric: tabular-nums`, bez automatycznej zmiany wszystkich liczb na Mono.
4. Ustalić właściwe fallbacki, polskie znaki, zachowanie przy niedostępności fontu oraz zakres wag na podstawie rzeczywistych plików. Nie dodawać nowych fontów ani zdalnych zależności bez potrzeby.
5. Przed i po migracji spisać computed `font-family`, `font-size`, `font-weight`, `line-height` i `letter-spacing` dla H1, H2, tekstu, etykiety, pola, przycisku, tabeli i statusu na reprezentatywnych ekranach. Sprawdzić 320/390/768/1280/1600 px oraz powiększenie tekstu/strony do 200%; zrzuty są uzupełnieniem pomiarów, nie dowodem faktycznie załadowanego fontu.

## 4. Kolejność i zależności

| Pakiet | Karty | Rezultat | Zależności |
|---|---|---|---|
| 0. Inwentaryzacja i punkt odniesienia | UI-00, TYP-01 | Mapa ekranów, stan CSS i potwierdzone problemy | Brak |
| A. Zaufanie do wyniku i bezpieczny start | UI-01–03 | Pełna informacja o wynikach, jednoznaczny zakres OC i podsumowanie | UI-00; UI-01 może wymagać kontraktu API |
| B. Typografia i wspólne wzorce | TYP-02–04, UI-04 | Jedna skala pisma, akcji, stanów i pól | TYP-01; wdrażać etapami z modułami |
| C. Przebieg OC | UI-05–08 | Czytelny import, kontrola, błędy, postęp i wyniki | UI-02–04 |
| D. Praca z firmami i historia | UI-09–12 | Pula, przydział, kontakt oraz wyszukiwanie i powrót | UI-04; nie zmieniać zakresów uprawnień |
| E. Porównywarka i weryfikacja | UI-13–15 | Czytelny przebieg i decyzje, dostępne karty weryfikacji | UI-01, UI-04 |
| F. Konta, raporty i administracja | UI-16–20 | Spójne zarządzanie, lepsze ścieżki zależne od roli | UI-04; UI-19 wymaga sprawdzenia uprawnień |
| G. Odbiór | QA-01 | Wyniki testów, zrzuty i ograniczenia na jednym buildzie | Pakiety objęte wdrożeniem |

## 5. Karty implementacyjne

### UI-00 — punkt odniesienia i mapa stanów · P1

**Pliki:** `apps/web/app/**`, istniejące `apps/web/scripts/*-ui-smoke.cjs`, materiały `output/`.

1. Uruchomić frontend w odizolowanym scenariuszu z syntetycznymi odpowiedziami API lub w bezpiecznym środowisku testowym. Nie uruchamiać portali live ani modyfikować wspólnej bazy. Zanotować commit, zakres niezapisanych zmian i sposób uruchomienia.
2. Zebrać aktualne zrzuty oraz computed styles dla ról pracownik, menedżer, administrator, recenzent, audytor; dla każdego ekranu sprawdzić stany pusty, dane, ładowanie, błąd i brak uprawnień tam, gdzie występują. Oznaczyć scenariusze, których nie dało się odtworzyć.
3. Zweryfikować ustalenia wcześniejszych raportów i niniejszych kart, w szczególności mobilne pole wyszukiwania i obecne zachowanie limitów prowizji. Nie przepisywać już działającej funkcji.

**Odbiór:** mapa URL/roli/stanu/szerokości oraz lista potwierdzonych i niepotwierdzonych ustaleń. Testowe dane nie zawierają danych klientów.

### UI-01 — kompletność wyników prowizji · P1

**Pliki:** `apps/web/app/tools/commission-comparison/workspace.tsx`, `workspace.module.css`, odpowiednie API i testy porównywarki po sprawdzeniu kontraktu.

1. Potwierdzić, jak API i eksport ograniczają wyniki. Interfejs w aktualnym kodzie renderuje `issueRows.slice(0, 500)` i `reverse_audit.rows.slice(0, 200)`; nie zakładać, że eksport ma ten sam zakres.
2. Udostępnić przegląd pełnego dostępnego zbioru przez paginację lub filtrowanie; gdy pełny zbiór wymaga API, zaprojektować stronicowanie i stabilną kolejność po stronie serwera. Nie ładować bez ograniczeń dużych zbiorów tylko dla UI.
3. Pokazać „X–Y z Z” albo jawny komunikat o znanym limicie; oddzielnie dla obu tabel. Umożliwić filtrowanie rodzaju problemu i podstawowych pól, jeśli kontrakt zapewnia poprawny zakres.
4. Zachować numery polis, źródło, statusy i znaczenie wyników; wyjaśnić zakres dostępnego eksportu.

**Odbiór:** na danych >500 i >200 użytkownik może rozpoznać łączną liczbę i dotrzeć do pozycji poza pierwszymi limitami, albo widzi jawne ograniczenie API. Brak ukrywania danych przez filtr lub zmianę strony; puste wyniki i błąd API są odróżnione. Test nie zakłada kompletności eksportu bez jej sprawdzenia.

### UI-02 — zakres wyboru w OC · P1

**Pliki:** `run-submission-launcher.tsx`, `tools/oc-policy-verification/CompanySelection.tsx`, `automation.css`, `run-submissions.css`.

1. Przedstawić dwa rozłączne scenariusze: wszystkie gotowe firmy oraz wybrane firmy; wybrany tryb musi być czytelny wizualnie i dostępny dla czytnika ekranu.
2. Pokazać liczbę firm i zakres działania, a jeden główny przycisk nazwać odpowiednio do wybranego scenariusza. Wyjaśnić limit 500 dla wyboru oraz sposób porcjowania całego importu bez zmiany aktualnych reguł.
3. Zachować wybór między stronami, zakres zbiorczego zaznaczenia, przywracanie szkicu, aktualizację podglądu i ponowne potwierdzenie po zmianie danych.

**Odbiór:** dla 0, 1, 500 i większego całego importu podsumowanie jednoznacznie wskazuje zakres i liczbę. Przełączanie trybu nie uruchamia procesu; klawiatura i czytnik rozpoznają wybrany tryb. Testy powrotu, odświeżenia i zmiany rewizji nie gubią stanu ani nie stosują starego podglądu.

### UI-03 — podsumowanie i potwierdzenie startu · P1

**Pliki:** `run-submission-launcher.tsx`, `automation-flow.ts`, `automation-workspace.tsx`.

1. W jednym podsumowaniu pokazać gotowe, pominięte i wymagające uwagi firmy, datę odniesienia, nazwę importu i ewentualne blokady.
2. Każdej blokadzie przypisać możliwy następny krok i rolę odpowiedzialną. Przycisk nazwać skutkiem i liczbą; brak uprawnień wyjaśnić bez ujawniania danych poza zakresem.
3. Zachować podwójne zabezpieczenia przed niepotwierdzonym i powtórnym uruchomieniem, idempotencję oraz istniejące zachowanie przy niepewnej odpowiedzi serwera.

**Odbiór:** w scenariuszach gotowy, brak firm, brak uprawnień, niedostępne usługi, konflikt podglądu i brak odpowiedzi użytkownik widzi właściwy zakres, stan oraz bezpieczny następny krok; test nie uruchamia portali.

### TYP-01 — pomiar krojów i kaskady · P2

**Pliki:** `layout.tsx`, `styles/tokens.css`, `styles/theme.css`, `styles/light-theme.css`, `globals.css`, `admin.css` i style ekranów z tabeli typograficznej.

1. Spisać deklaracje, pochodzenie oraz faktycznie zastosowane computed styles dla wzorcowych elementów i stanów na każdej rodzinie ekranów. Zbadać również przyciski i pola dziedziczące `font`.
2. Sprawdzić dostępne zakresy wag plików, odwzorowanie 500 dla Mono oraz kursywę; potwierdzić font przez `document.fonts` i inspekcję stylu. Zwrócić uwagę na `font-synthesis: none`.
3. Udokumentować szczególne reguły i priorytet CSS ładowanego na poziomie layoutu oraz importowanego przez komponenty. Ustalić faktyczne, a nie założone, kolejności w buildzie.

**Odbiór:** tabela wyników przed zmianą z oznaczeniem aktywnej reguły i rozbieżności; każdy przypadek ma przypisany ekran i element.

### TYP-02 — tokeny i wspólne komponenty typograficzne · P2

**Pliki:** `styles/tokens.css`, `styles/theme.css`, `styles/light-theme.css`, style wspólnych kontrolek.

1. Wprowadzić semantyczne tokeny fontów, wielkości, wag i interlinii zgodnie z kontraktem z rozdziału 3; zachować istniejące nazwy zmiennych fontów Next.
2. Przypisać tokeny do `body`, H1–H3, etykiet, pól, przycisków, tabel, statusów i tekstu pomocniczego. Ustalić wyjątki dla wizerunkowego Newsreader i danych technicznych.
3. Przenieść starsze aktywne deklaracje na tokeny, sprawdzając kaskadę moduł po module. Nie usuwać fallbacków ani nie scalać fontów przy pomocy `!important` jako ogólnej poprawki.

**Odbiór:** zgodność computed styles z tabelą tokenów, brak niezamierzonych Aptos/Segoe/Consolas w aktywnych komponentach, polskie znaki i czytelne zawijanie przy 200%. Potwierdzić ewentualne świadome wyjątki.

### TYP-03 — migracja typografii ekranów · P2

**Pliki:** `dashboard/dashboard.css`, `leads/*.css`, `tools/oc-policy-verification/automation.css`, `tools/commission-comparison/workspace.module.css`, `history.css`, `review.css`, `admin.css`, `auth-recovery.css`, `gold-toolbar.css`.

1. Migrować ekranami według tabeli w rozdziale 3, najpierw shell i OC, potem firmy, porównywarka oraz administracja i wejście.
2. Zamienić aktywne mikroskopijne etykiety/teksty danych na odpowiednie tokeny, dopasować układ i szerokości. Nie powiększać jedynie fontu bez sprawdzenia obcięcia, przepełnienia tabel i przycisków.
3. Ujednolicić H1/H2, akcje i dane pomocnicze w ekranach o tej samej funkcji; liczby o istotnym znaczeniu pozostają czytelne także w kartach mobilnych.

**Odbiór:** wszystkie rodziny ekranów z tabeli przeszły pomiar i porównanie, bez nowych poziomych przepełnień poza celowo przewijaną tabelą, utraty tekstu lub zasłonięcia kontrolek. Lista wyjątków jest jawna.

### TYP-04 — odbiór fontów i wariantów · P2

**Pliki:** istniejące testy przeglądarkowe `apps/web/scripts/`, materiały z UI-00.

1. Zebrać reprezentatywne zrzuty przed/po dla desktopu i mobile oraz pomiary stylów. Obejrzeć również stan bez załadowanego fontu, długie nazwy, polskie znaki i zoom.
2. Dopisać ukierunkowane kontrole w istniejących testach wyłącznie dla kluczowych wspólnych regresji: załadowanie fontu, czytelny rozmiar kluczowych etykiet oraz brak obciętych akcji.

**Odbiór:** dokumentacja wyników i wyjątki; brak deklaracji pełnej zgodności WCAG bez osobnego audytu.

### UI-04 — wspólne akcje, stany i język · P2

**Pliki:** `styles/`, `components/ui/`, wspólne komponenty i właściwe style modułów.

1. Zdefiniować wzorce przycisku głównego, pomocniczego i niebezpiecznego; formularza, filtra, statusu, pustej listy oraz komunikatu błędu. Nie stosować koloru jako jedynego nośnika znaczenia.
2. Ustalić słownik „firma”, „import”, „sprawdzenie”, „zadanie”, „wynik”, „przydział”; zmapować techniczne terminy do jasnych opisów, szczegóły pozostawiając dostępne uprawnionym osobom.
3. Dla komunikatu określić stan, utrzymanie danych i bezpieczne działanie. Zapewnić `role=status`/`alert` tam, gdzie jest to uzasadnione, oraz widoczny fokus.

**Odbiór:** te same funkcje są rozpoznawalne w OC, firmach, prowizjach i administracji; stany nie podszywają się pod sukces i są obsługiwane klawiaturą.

### UI-05 — import i kontrola danych OC · P2

**Pliki:** `workspace.tsx`, `automation-workspace.tsx`, `automation.css`, wspólne style tabel.

1. Przed wyborem pliku pokazać wymagany format, arkusz i wymagane kolumny zgodnie z bieżącym kontraktem; po imporcie nazwę, liczby i następną akcję.
2. Ujednolicić rozmiar pola wyszukiwania i filtra. Na mobile przedstawić nazwę, stan i akcję w pierwszej widocznej części wiersza lub karty; pozostałe dane pozostają dostępne.
3. Oddzielić stan pusty, brak wyników filtrów, błąd i ładowanie. Zachować paginację oraz powrót do importu.

**Odbiór:** 320/390 px i desktop, długie nazwy, brak identyfikatora, kilka stron i klawiatura; status nie wymaga poziomego przewijania, pola i ich etykiety są czytelne.

### UI-06 — REGON i przygotowanie danych · P2

**Pliki:** `enrichment-review.tsx`, `import-preparation-panel.tsx`, `enrichment-jobs.css`, `import-preparations.css`.

1. Rozdzielić wyłączoną konfigurację, błąd, brak wyniku i trwającą pracę. Podać możliwe działanie i informację, czy wolno kontynuować, zgodnie z rzeczywistą logiką.
2. Przedstawić deduplikację w kategoriach firm gotowych, pominiętych i wymagających decyzji; zachować dostęp do źródła i wyjaśnienie wpływu na oryginalny import.
3. Umożliwić przejście od licznika problemów do odpowiadającej listy, jeśli dostępny jest właściwy filtr.

**Odbiór:** syntetyczne stany ready/disabled/offline/unknown, brak wyniku i konflikt danych; komunikat nie sugeruje możliwości, której system nie zapewnia, a powrót nie traci kontekstu.

### UI-07 — przebieg zadań i interwencje OC · P2

**Pliki:** `workspace.tsx`, `run-submission-launcher.tsx`, `automation-status-copy.ts`, `components/tools/AutomationHealthPanel.tsx`.

1. Rozdzielić stan całej operacji i pojedynczej firmy, eksponować postęp oraz liczbę interwencji.
2. Przy SMS, danych ręcznych, błędzie i oczekiwaniu pokazać właściwe działanie i konsekwencję; zachować kontrolę statusu i uprawnień.
3. Wstrzymanie, wznowienie i anulowanie opisują rzeczywisty asynchroniczny stan i nie obiecują skutku przed potwierdzeniem.

**Odbiór:** kolejka, aktywny, oczekujący, wstrzymywany, wstrzymany, zakończony, anulowany i błąd; testy kontrolują powtarzanie akcji i odzyskiwanie po konflikcie.

### UI-08 — wyniki i eksport OC · P2

**Pliki:** `result-set-workspace.tsx`, `workspace.tsx`, `run-submission-launcher.tsx`.

1. Rozdzielić gotowe wyniki, brak polis i pozycje wymagające działania. Zaznaczyć datę i zakres eksportu.
2. Dla menedżera zapewnić przejście do przydziału odpowiedniego zestawu, dla pracownika do listy jego firm; respektować uprawnienia.
3. Zachować aktualizacje w toku oraz dostępność wyniku po usunięciu importu zgodnie z istniejącym kontraktem.

**Odbiór:** różne wyniki, częściowe zakończenie, brak prawa pobierania i brak danych; link lub eksport obejmuje tylko jawnie wskazany zakres.

### UI-09 — dashboard i katalog narzędzi · P2

**Pliki:** `dashboard/DashboardWorkspace.tsx`, `dashboard/dashboard.css`, `tools/tool-catalog.tsx`.

1. Priorytetowo pokazać zadania wymagające działania oraz rolę i zakres użytkownika. Zweryfikować CTA „Otwórz wyniki” dla trwających i oczekujących operacji.
2. Przy kartach narzędzi podać cel, wejście, wyjście i dostępne uprawnienie. Brak uprawnień wyjaśnić bez nieuprawnionych akcji.
3. Na mobile zachować logiczną kolejność listy i szczegółów; sprawdzić puste i błędne dane.

**Odbiór:** role i stany prowadzą do właściwego kontekstu; nie pojawia się fałszywy licznik ani akcja niedostępna dla danej roli.

### UI-10 — firmy, pula i przydział · P2

**Pliki:** `leads/LeadWorkspace.tsx`, `LeadAllocationPanel.tsx`, `leads.css`, `lead-query.ts`.

1. Pokazać aktualny zakres puli, filtrów i eksportu. Przy przydziale czytelnie określić odbiorcę, liczbę i zakres, także poza bieżącą stroną.
2. Dla pracownika uwypuklić firmy do kontaktu; potwierdzać zapis statusu przy konkretnej firmie i zapewnić obsługę błędu.
3. Zachować paginację, filtry w URL, stan powrotu, wersjonowanie i uprawnienia; termin „lead” w tekstach użytkowych zastępować „firmą” tylko tam, gdzie znaczenie jest tożsame.

**Odbiór:** operator/menedżer, pusty zakres, wiele stron, zakres z zestawu i całej puli, konflikt oraz brak prawa eksportu. Żadna zmiana nie rozszerza zakresu danych.

### UI-11 — szczegóły firmy i kolejka kontaktów · P2

**Pliki:** `leads/LeadWorkspace.tsx`, `leads/leads.css`, `lead-view-memory.ts`.

1. Priorytet: kontakt, wynik OC, decyzja po rozmowie i kolejna firma; techniczne ID umieścić w szczegółach.
2. Zachować poprawne `tel:`/`mailto:`, powrót do filtrowanej listy i poprzednia/następna. Pozycję w kolejce pokazywać tylko gdy źródło jest wiarygodne.
3. Nie zmieniać automatycznie statusu przy przejściu ani nie usuwać potwierdzenia zwolnienia przydziału.

**Odbiór:** pierwsza/ostatnia firma, długie dane, brak kontaktu, różne role, konflikt zapisu i mobile; powrót zachowuje kontekst.

### UI-12 — historia importów, zadań, wyników i zgłoszeń · P2

**Pliki:** `history/HistoryList.tsx`, `history.css`, `submissions/[id]/submission-detail.tsx`.

1. Ujednolicić kartę wpisu: nazwa, data, stan, zakres i główna akcja. Wyjaśnić rozróżnienie import/zadanie/wynik/zgłoszenie.
2. Rozróżnić pustą historię i brak wyników filtrów; kody błędu i ID przenieść do szczegółów z zachowaniem informacji.
3. W podglądzie usuwania przejrzyście wypunktować faktyczne skutki oraz dane zachowane; nie zmieniać autoryzacji, podglądu ani potwierdzeń.

**Odbiór:** trzy rodzaje historii, różne statusy, filtry, paginacja, uprawnienia i usuwanie w syntetycznym środowisku; opis zgodny z odpowiedzią API.

### UI-13 — nowa analiza i historia prowizji · P2

**Pliki:** `tools/commission-comparison/workspace.tsx`, `workspace.module.css`.

1. Ułożyć proces: pliki, okres, gotowość, start. Wskazać rodzaje wymaganych danych według aktualnej logiki i zaznaczenie do konkretnej analizy.
2. Pokazać warunki gotowości i prowadzić do brakującego elementu; zachować wersję słownika, prawa dostępu oraz czytelne stany zapisu i błędu.
3. W historii wyróżnić zakres dat, stan i liczbę problemów; pusty stan prowadzi do nowej analizy.

**Odbiór:** brak każdego wymaganego elementu, dobry zestaw, błąd odczytu, brak uprawnień i mobile; brak pozornej gotowości przy awarii API.

### UI-14 — wynik i słownik prowizji · P2

**Pliki:** porównywarka, jej style i testy.

1. Po UI-01 dodać zrozumiałe kategorie wyników, filtry i rozwijane szczegóły szerokiej tabeli. Przedstawić zakres i pochodzenie danych.
2. W słowniku odróżnić roboczą, aktywną i archiwalną wersję. Przy zapisie po `blur` pokazać stan zapisywania, sukces i błąd powiązany z pozycją; nie zgubić zmiany przy awarii.
3. Przed publikacją pokazać podsumowanie braków i skutek dla nowych analiz; zachować model wersjonowania oraz uprawnienia.

**Odbiór:** wiele wierszy, edycja i błąd sieci, zmiana wersji, publikacja, widok read-only i wąski ekran; brak niejawnego uznania zapisu za poprawny.

### UI-15 — weryfikacja korekt i konfliktów · P2

**Pliki:** `review/ReviewPage.tsx`, `review.css`.

1. Przedstawić obecną i proponowaną wartość, źródło i skutek decyzji; język techniczny przenieść do szczegółów.
2. Uporządkować wyszukiwanie i wybór importu, zachowując filtry URL i paginację.
3. Zapewnić prawidłowy wzorzec klawiatury dla tablist/tabpanel albo użyć semantyki zwykłych przycisków nawigacyjnych; sprawdzić fokus po zmianie widoku.

**Odbiór:** operator, recenzent i audytor; pending/approved/rejected/open/resolved, konflikty wersji, klawiatura i mały ekran.

### UI-16 — logowanie i odzyskiwanie · P2

**Pliki:** `page.tsx`, `auth-recovery-forms.tsx`, `auth-recovery.css`, `styles/theme.css`.

1. Ujednolicić skalę i strukturę formularzy; ograniczyć dominację części wizerunkowej. Wprowadzić widoczną pomoc dla hasła, jeśli jest to użyteczne i dostępne klawiaturą.
2. Stan wyłączonego odzyskiwania powinien podawać konkretny kontakt tylko wtedy, gdy aplikacja zna właściwą osobę lub kanał; inaczej zachować bezpieczną instrukcję kontaktu z administratorem.
3. Obsłużyć wygasły i zużyty link oraz skuteczny reset, zgodnie z polityką bezpieczeństwa i istniejącymi komunikatami niedającymi możliwości enumeracji kont.

**Odbiór:** desktop/mobile, klawiatura, błąd logowania, wyłączona/włączona funkcja, nieprawidłowy token, reset i `returnTo`; bez wycieku informacji o istnieniu konta.

### UI-17 — konto, zespół i dostępy · P2

**Pliki:** `account/page.tsx`, `team/TeamWorkspace.tsx`, `access/AccessWorkspace.tsx`, odpowiadające style.

1. Konto uporządkować na hasło, adres odzyskiwania i sesje; dla wąskich ekranów zaprojektować czytelną alternatywę dla szerokiej tabeli.
2. W zespole dać pierwszeństwo wyszukaniu osoby, formularz dodania uczynić łatwo odnajdywalnym. Przy dostępie rozróżnić uruchamianie, odczyt i pobieranie.
3. Przy automatycznym zapisie dostępu pokazać odpowiedź serwera oraz obsłużyć niepowodzenie; zachować reguły uprawnień i potwierdzeń.

**Odbiór:** rola, wymuszona zmiana hasła, brak odzyskiwania, wiele sesji, brak uprawnień, błąd zapisu i długie nazwy; żadne dane logowania nie trafiają do wyników testu.

### UI-18 — powiadomienia · P2

**Pliki:** `notifications/NotificationWorkspace.tsx`, `platform-pages.css`, `LeadSidebar.tsx`.

1. Odróżnić sprawy do działania i informacje, wskazać kontekst biznesowy dostępny w danych i właściwy link.
2. Zachować oznaczanie przeczytania i aktualizację licznika; w pustym stanie opisać źródła przyszłych powiadomień.

**Odbiór:** nieprzeczytane/przeczytane, błąd sieci, pusta lista, brak sesji i poprawny cel linku, bez podwójnej mutacji.

### UI-19 — raporty i dziennik · P2

**Pliki:** `reports/ReportsWorkspace.tsx`, `reports.css`, `audit/AuditPage.tsx`, `admin/page.tsx`.

1. Wyeksponować okres, zakres i definicje wskaźników; odróżnić liczbę historyczną od stanu bieżącego. Przejścia do list stosować tylko dla zgodnych zakresów i uprawnień.
2. Sprawdzić link menedżera do `/admin#reports`: jeśli cel jest niedostępny dla tej roli, zaprojektować właściwy dostępny cel albo wyjaśnić ograniczenie; nie rozszerzać uprawnień dla samego UI.
3. Podstawowe filtry audytu oprzeć na znaczących nazwach, identyfikatory zachować w filtrach zaawansowanych.

**Odbiór:** administrator, menedżer i audytor, zakres dat, brak danych, filtrowanie i nawigacja; liczby są zgodne z API oraz definicją.

### UI-20 — nawigacja i panel administracyjny · P2/P3

**Pliki:** `leads/LeadSidebar.tsx`, `platform-route-frame.tsx`, `admin/page.tsx`, `admin.css`, `legacy-platform-frame.css`.

1. Zmapować pozycje dla każdej roli, ujednolicić nazwy i grupowanie; utrzymać dostęp klawiaturą do zwiniętego menu i obecne zachowanie mobilnego dialogu.
2. Zaprojektować podział siedmiu sekcji administracji na jednoznaczne widoki lub zachować sekcje z czytelną nawigacją, wybierając rozwiązanie po pomiarze pracy użytkownika. Obsłużyć istniejące linki hash i ich historię.
3. Zmniejszyć dekoracyjny nagłówek, wyeksponować sprawy wymagające działania i przeorganizować filtry; techniczne informacje diagnostyczne pozostawić łatwo dostępne administratorowi.
4. Podział sekcji nie może zmienić danych, uprawnień, zależności między formularzami, potwierdzeń ani udostępniać danych innym rolom.

**Odbiór:** wszystkie role i sekcje, bezpośredni link z hashem, back/forward, mobile drawer, Escape i powrót fokusu; istniejące testy administracji oraz zmiany uprawnień pozostają zielone.

## 6. Wspólny odbiór i testy — QA-01

1. Przed zmianą i po każdym pakiecie przejść scenariusze zgodne z jego zakresem na syntetycznym API. Zachować dowody i nazwy builda; nie uruchamiać zadań w portalach zewnętrznych.
2. Uruchomić odpowiednie istniejące smoke testy: OC (`oc-workspace-ui-smoke.cjs`, `run-submission-ui-smoke.cjs`, `w4-enrichment-ui-smoke.cjs`), firmy/role (`lead-ui-smoke.cjs`, `manager-ui-smoke.cjs`, `tool-grants-ui-smoke.cjs`), weryfikacja/historia/audyt/admin (`review-ui-smoke.cjs`, `history-ui-smoke.cjs`, `audit-ui-smoke.cjs`, `admin-ui-smoke.cjs`) oraz testy porównywarki dostępne w repozytorium. Zakres dobierać do zmienionych części; uzupełnić testy dla nowych istotnych stanów.
3. Po integracji wykonać build `npm run build -w @goldis/web`; poprawić regresje przed rozszerzaniem zakresu testów. Sprawdzić klawiaturę, fokus, stany asynchroniczne, 320/390/768/1280/1600 px, zoom 200%, polskie znaki, długie dane i preferencję ograniczenia ruchu.
4. Przejść na jednym buildzie: logowanie → import → kontrola → przygotowanie → wybór → podsumowanie → syntetyczny przebieg → wynik → przydział → kontakt oraz równolegle analiza prowizji → słownik → wynik → historia. Uwzględnić przerwanie i wznowienie, pusty stan, błąd i brak uprawnień.
5. Przeprowadzić obserwację z pracownikiem i menedżerem oraz osobny test z czytnikiem ekranu. Zapisać problemy i ograniczenia; syntetyczne UI nie potwierdza działania produkcyjnego backendu, workera ani portali.

## 7. Warunki ukończenia poszczególnych pakietów

- Każda karta ma wskazany wynik kontroli stanu początkowego, zakres faktycznych zmian, scenariusze i wynik testów.
- Brak niejawnego ograniczenia wyniku, niejasnego zakresu przed startem i komunikatu sugerującego niepotwierdzony sukces.
- Zmienione ekrany spełniają kontrakt typografii albo mają uzasadniony, udokumentowany wyjątek. Widoczne teksty i akcje są czytelne na sprawdzanych szerokościach i przy powiększeniu.
- Zmiany nie naruszają uprawnień, zapisów, danych, bezpieczeństwa ani istniejących ścieżek bezpośrednich; ograniczenia testów są jawne.

## 8. Decyzje do potwierdzenia podczas prac

1. Jak nazywać poziomy „sprawdzenie”, „zadanie”, „zgłoszenie” i „wynik”, by odzwierciedlały słownictwo firmy? Do czasu decyzji zachować znaczenie istniejących kontraktów.
2. Który scenariusz wyboru OC jest częstszy: cały import czy wybór firm? Oba muszą pozostać równie jednoznaczne niezależnie od wyniku obserwacji.
3. Czy użytkownicy chcą podziału panelu administracji na osobne podstrony, czy wystarczy lepsza nawigacja w istniejącym widoku? Zachować działanie dotychczasowych linków.
4. Jaki kanał kontaktu do administratora może zostać bezpiecznie pokazany przy wyłączonym odzyskiwaniu hasła?
5. Czy pełne wyniki prowizji są już dostępne w istniejącym API i eksporcie, czy potrzebny jest nowy kontrakt stronicowania? Potwierdzić przed oszacowaniem UI-01.

## 9. Rejestr wykonania i walidacji — 26 listopada 2026 r.

### Wdrożone w tej realizacji

- **TYP-02/03:** dodano semantyczne tokeny skali i warstwę typografii ładowaną po istniejących arkuszach. Hanken Grotesk obsługuje tekst operacyjny, etykiety, nagłówki i KPI; liczby używają cyfr tabularnych. Mono pozostaje dla identyfikatorów i kodów technicznych. Skorygowano też rozmiary tekstu pomocniczego.
- **TYP-01/04 — pomiar częściowy:** `ttx` potwierdził Hanken jako zmienny 100–900, Newsreader jako zmienny 200–800 z osią optyczną i IBM Plex Mono jako statyczny 400. W przeglądarce test sprawdza załadowanie lokalnego Hanken i zgodność H1 z tekstem na historii oraz porównywarce; kontroluje też rozmiar etykiety filtra. Nie wykonano pełnej tabeli pomiarów wszystkich selektorów na każdym ekranie ani zoomu 200%.
- **UI-01:** usunięto limity renderowania 500/200 i dodano oddzielną paginację po 100 rekordów oraz liczniki zakresu dla obu tabel porównywarki. `getRun` zwraca pełny zapisany snapshot, a eksport przekazuje pełny wynik do silnika. XLSX zawiera arkusze Podsumowanie, Problemy, Do wyjaśnienia i Pozycje; nie zawiera osobnej listy `reverse_audit`, co jest teraz jawnie opisane przy pobieraniu.
- **UI-02/03:** doprecyzowano nazwy i hierarchię akcji dla całego importu i zaznaczonych firm; pusty wybór jest zablokowany. Podsumowanie przed startem, jawne potwierdzenie i istniejące zabezpieczenia startu przeszły smoke testy.
- **UI-05:** na mobile kontrola importu pokazuje karty firm ze stanem, numerem wiersza i danymi identyfikacyjnymi. Tabela pozostaje widokiem szerokiego ekranu. W obu widokach wyszukiwarka ma 44 px wysokości.
- **UI-12:** kody błędów i identyfikatory w historii są dostępne w rozwijanych szczegółach technicznych, zamiast dominować w głównym wierszu.
- **UI-15:** kolejki korekt i konfliktów obsługują strzałki, Home/End, roving tabindex oraz powiązanie tab/tabpanel; fokus klawiatury jest sprawdzany w smoke teście.
- Zaktualizowano kontrole smoke tak, by obejmowały nowe etykiety, paginację poza wcześniejszymi limitami, widok mobilny, załadowanie fontu i ujawnianie szczegółów technicznych.

### Walidacja na jednym buildzie produkcyjnym

- `npm run build -w @goldis/web` — **PASS**, kompilacja Next.js i TypeScript.
- 13 zestawów `*-ui-smoke.cjs` oraz `ui-polish-smoke.cjs` — **14/14 PASS**: SMS/interwencje, wzbogacanie REGON, admin, historie/usuwanie, role i dostępy, audyt, review, zgłoszenia, OC, firmy, menedżer i porównywarka.
- Dane API w tych testach były syntetyczne; nie uruchamiano zadań na portalach ubezpieczycieli. Test paginacji obejmował 501 problemów i 203 rekordy audytu odwrotnego, z dostępem do ostatnich pozycji.
- Obejrzano zrzut etapu kontroli OC przy 390 px: karty pokazują nazwę i stan bez poziomego przewijania. Smoke obejmuje szerokości 320–1920 px w zależności od ekranu; nie zastępuje to manualnego przejścia wszystkich stanów przy 200% zoomu.
- Zrzuty do odbioru: `docs/design/goldis/implementation-validation-2026-11-26/` (mobile 390 px, wybór firm i podsumowanie startu na desktopie 1280 px).

### Otwarty odbiór

- Nie wykonano obserwacji pracy z pracownikiem i menedżerem ani osobnego badania czytnikiem ekranu. Testy automatyczne nie potwierdzają działania produkcyjnego backendu, workera ani zewnętrznych portali.
- Nie zmieniano zakresów uprawnień ani kontraktów API. Jeśli produkt chce także arkusz dla `reverse_audit`, to wymaga osobnej zmiany eksportera i uzgodnienia formatu; na razie jego brak jest jawny.
- Decyzje z rozdziału 8 dotyczące nazewnictwa, częstości scenariuszy OC, układu administracji i kanału kontaktowego pozostają bez zmian.
