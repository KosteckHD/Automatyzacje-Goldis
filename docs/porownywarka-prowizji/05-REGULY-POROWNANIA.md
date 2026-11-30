# P05 — reguły porównania w Pythonie

Zależności: P01–P04. Efekt: deterministyczny wynik, odtwarzający v7 i wskazujący konkretne przyczyny niepewności. Przetwarzanie nie potrzebuje silnika arkuszy.

## 1. Wejście funkcji domenowej

Funkcja otrzymuje znormalizowane rekordy, zakres dat, niezmienne wersje słownika/przypisań/normalizacji oraz opcjonalną wersję zatwierdzonych wyjaśnień. Nie odczytuje aktywnego słownika z bazy w połowie pracy, nie odpytuje portali i nie aktualizuje plików klienta.

Wyjście zawiera osobno wyniki polis, wyniki pozycji, kontrolę odwrotną, niepewności i liczniki o jawnej jednostce. Każdy wynik ma dowód źródłowy i stabilny kod przyczyny.

## 2. Czynności implementacyjne

### P05.1 — wybór polis CRM

1. Wybrać polisy według daty wystawienia, włącznie z obiema granicami.
2. Pokazać liczbę wszystkich, wcześniejszych, wybranych i późniejszych polis.
3. Zachować dane całego dostarczonego CRM dla osobnej kontroli odwrotnej.
4. Sprzeczne duplikaty i brak daty pokazać jawnie, nie usuwać bez informacji.

### P05.2 — rozpoznanie numeru

Zachować źródłowy numer oraz klucz porównania. Numery są tekstem:

| TU | Reguła potwierdzona w prototypie |
| --- | --- |
| AGRO | `1002N01740628 → 01740628`; zera wiodące pozostają. |
| Compensa | `22014-1849756 → 1849756`. |
| OMINIMO | `OMPLINS260901320547 → 260901320547`. |
| UNIQA | `2026-4054286584 → 4054286584`. |
| Allianz | Końcowy człon po ostatnim myślniku; bez myślnika numer pozostaje bez zmian. |
| PZU | Uzgodnione dopasowanie numeru z sufiksem, z ochroną przed kilkoma możliwymi wznowieniami. |

W ASF można potwierdzić także skrót numeru Allianz z prefiksem `260`, pojedynczy wariant sufiksu EUROINS i prefiks TUW TUW zgodny z kodem ryzyka. Warunkiem jest zgodna data umowy ASF i wystawienia CRM oraz jeden numer bazowy przypisany do jednej polisy w całym dostarczonym CRM. Reguła działa również w kontroli raportów względem CRM.

Pozostałe reguły i ograniczone aliasy TU przenieść z v7 wraz z testami. Nie zamieniać ich w globalne porównywanie końcówek. Alias DA Direkt → OMINIMO pozostaje ograniczony do rozpoznanego formatu numeru, a nie całego TU.

Dopasowanie ma poziom: dokładne, potwierdzona reguła formatu, kandydat albo brak. Kolizja kilku numerów lub różnica TU pozostaje kandydatem. Wiele rat/ryzyk jednego potwierdzonego numeru nie jest kolizją.

### P05.3 — wybór osoby

Stawkę wybiera OFWCA danego wiersza rozliczenia. Aliasy nazw/ID pochodzą z wersjonowanego katalogu agentów. Wystawca CRM i konto uruchamiające analizę nie zastępują OFWCA. Gdy rozliczenia brak, właściciel może pozostać nieustalony. Kilku OFWCA przy jednej polisie pokazujemy wraz z przypisaniami, zamiast wybierać pierwszego.

### P05.4 — wybór reguły stawki

1. Zastosować ochronę dla brakującego procentu, korekt, zerowego/ujemnego inkasa i nieznanej osoby zgodnie z v7.
2. Rozpoznać TU, profil/kanał, kod i nazwę ryzyka oraz wariant.
3. Wybrać jedną regułę według jawnej specyficzności i warunków, nie kolejności w pliku.
4. Dla PZU użyć NOWE dla Nowego biznesu i WZNOWIENIE AKTYWNE dla aktywnego wznowienia. Sprzeczne lub nieznane oznaczenia pozostają bez oceny.
5. Zachować różnice Oli/Maćka, Panel/POS/flota, HDI, online i progi inkasa.
6. Dla HDI Zielona Karta stosować odrębną stawkę Maćka 11%, zamiast ogólnego OC 12%.
7. Status nieoferowania lub braku stawki w obecności rzeczywistego rozliczenia daje informację do wyjaśnienia; nie usuwa tego rozliczenia.
8. Brak jednoznacznego przypisania, pakietu lub progu nie pozwala wybrać takiej stawki, która akurat pasuje do procentu ASF.

Nowe snapshoty reguł przechowują TU, profil, kod/nazwę ryzyka, wariant, OFWCA, priorytet, źródło, status pewności i jawny okres obowiązywania wraz z podstawą daty (`CRM_ISSUE_DATE` albo `REPORT_CONTRACT_DATE`). W imporcie słownika można podać opcjonalne kolumny od G: `Obowiązuje od`, `Obowiązuje do`, `Podstawa daty`, `Status reguły`, `Priorytet`, `Profil`, `Kod ryzyka`. Puste pola zachowują metadane poprzedniej wersji; `BRAK` czyści granicę daty. Stare reguły bez dat otrzymują status nieznanej historii i dalej działają w przypiętym snapshotcie bez dopowiadania ich historycznego okresu.

Reguły z okresem porównujemy po zadeklarowanej dacie, z włączonymi granicami. Brak wymaganej daty albo luka w obowiązywaniu daje wyjaśnienie zamiast dopasowania stawki. Najpierw obowiązuje wyższy priorytet, a przy równym priorytecie bardziej szczegółowy warunek; dla remisu z tą samą stawką wybór jest stabilny. Publikacja odrzuca reguły o tej samej specyficzności i priorytecie, których warunki i daty mogą się pokrywać, gdy stawki są różne. Otrzymany procent ASF nie bierze udziału w wyborze.

Gdy brakuje reguły dla kodu lub wariantu, silnik może porównać wiersz z próbną stawką z ASF. Potrzebne są co najmniej dwie inne, jednoznacznie dopasowane polisy z tym samym TU, OFWCA, profilem, ryzykiem, grupą i rodzajem sprzedaży. Przykłady muszą mieć tę samą stawkę. Z porównania wyłączamy zwroty, korekty, niedodatnie inkaso i możliwe duplikaty. W przypadku składników OC i AC Allianz sprawdzamy dodatkowo zgodność zestawu kodów w rozbiciu pakietu.

Stawka próbna i odsyłacz do przykładu zapisują się w wyniku analizy. Przy rozbieżności pozycja pozostaje do sprawdzenia ze wskazaną stawką próbną. Słownik zachowuje pierwszeństwo, a przykład z ASF nie wyznacza warunków umowy ani podstawy prowizji od całego pakietu.

### Próbne reguły PZU dla sprawdzonego zbioru

Na prośbę użytkownika w silniku `commission-engine-v7.2-pzu-trial` zastosowano próbne stawki do wierszy ASF Macieja dotyczących polis PZU wystawionych według CRM od 1 czerwca do 30 września 2026: OC 10%, a przy jawnym oznaczeniu pakietu 15%; AC 15%; wskazane pozycje PZU Dom i PZU Doradca/Firma 25%. Reguła pakietu dotyczy oznaczenia na danym wierszu, nie samej obecności innego ryzyka przy polisie. Pozostałe pozycje oraz inne osoby i daty nadal korzystają z przypiętego słownika. Zwroty, korekty, zerowe lub nieustalone inkaso i niepewne dopasowania nie są rozstrzygane przez tę regułę.

To próba oparta na zaobserwowanych raportach, zatwierdzona przez użytkownika do weryfikacji, a nie dowód historycznych warunków umowy. Wynik zachowuje osobny identyfikator i opis źródła tej reguły; opublikowane wcześniejsze wyniki nie ulegają zmianie. Przed rozszerzeniem zakresu dat lub osób należy potwierdzić warunki u klientki.

### P05.5 — obliczenie różnicy

- Wartości w Pythonie są `Decimal` w punktach procentowych.
- Różnica = procent otrzymany minus oczekiwany.
- Tolerancja początkowa jest zgodna z v7: 0,000001 p.p. Nie zaokrąglać przed kwalifikacją.
- Zero jest liczbą. Brak wartości i status tekstowy nie są liczbami.
- Dla Warty bez procentów nie wyliczać ich z kwot i zerowego inkasa. To przypadek bez oceny, nie zgodność ani błąd procentu.
- Nie przeliczać różnicy procentowej na kwotę należności bez ustalenia właściwej podstawy, waluty, rat i korekt.

### P05.6 — dwa kierunki braków

**CRM → rozliczenia:** dla wybranego okresu szukamy we wszystkich wybranych, właściwych raportach. Dla Warty obecność w ASF albo Warcie wystarcza; nie wymagamy obecności w obu naraz. UNIQA w ASF i brak osobnego raportu muszą być opisane zgodnie z rzeczywistym zestawem danych.

W bezpośrednim raporcie Warty numer z sufiksem `W` i dwiema cyframi można powiązać z 12-cyfrowym numerem bazowym CRM, gdy zgadza się nazwa ubezpieczającego i występuje jedna polisa CRM oraz jeden numer raportu dla tej podstawy. Sprawdzamy także CRM spoza badanego okresu. Wiele wierszy z tym samym numerem raportu może oznaczać raty. Decyzja działa w obu kierunkach kontroli i ma zapisaną podstawę dopasowania.

**Rozliczenia → CRM:** przeszukujemy cały dostarczony CRM. Grupujemy według TU, źródła i numeru po normalizacji, zachowując wszystkie wiersze źródłowe. Data umowy ASF w okresie, poza okresem i brak daty Warty są oddzielnymi informacjami. Tych grup nie doliczamy do liczby polis z CRM bez rozliczenia.

Warta bezpośrednia zachowuje osobno kwotę zafakturowaną i do zafakturowania. Składka CRM ma charakter informacyjny. Okres pochodzi z pola pozycji lub z jawnego zakresu „Okres rozliczeniowy” nad tabelą. Pozycje bez ustalonego okresu mają osobny filtr. Wiarygodny identyfikator może scalić powtórzony wiersz o tym samym numerze, OFWCA, okresie, kwotach i statusie, z zachowaniem odsyłaczy do kopii. Zmiana stanu tego samego ID pozostaje nierozstrzygnięta. Pozycje o niepewnym dopasowaniu do CRM, możliwe duplikaty bez ID, błędne lub dwie niezerowe kwoty oraz ujemne kwoty bez jawnego oznaczenia korekty lub zwrotu pozostają poza potwierdzonymi sumami. Filtrowanie OFWCA następuje przed grupowaniem i sumowaniem.

Taką samą kwotę dla tej samej polisy i OFWCA, wykazaną w różnych raportach raz jako oczekującą, a raz jako zafakturowaną, traktuje się jako możliwą zmianę statusu także wtedy, gdy inkaso różni się między raportami. Obie pozycje pozostają do wyjaśnienia, chyba że ich niepuste identyfikatory są różne. Wyłączone pozycje sprawiają, że sumy są częściowe.

Niepewny numer nie jest pewnym brakiem. Brak w dostarczonych plikach nie potwierdza niewypłacenia prowizji.

### P05.7 — wyjaśnienia użytkownika

Powiązanie numerów lub przypisanie ryzyka zatwierdzone przez użytkownika zapisuje autora, uzasadnienie, zakres i źródło. Nie zmienia już opublikowanego wyniku w miejscu. Nowe przeliczenie przypina wersję tej decyzji. Decyzja dla jednej polisy nie staje się globalną regułą bez osobnego zatwierdzenia i testów kolizji.

## 3. Wynik pojedynczej pozycji

Zawiera: identyfikator polisy i źródła, oba numery, TU, OFWCA, kod/nazwę/profil, wariant, otrzymany i oczekiwany procent, różnicę, status dopasowania, status oceny, przyczynę, użyte reguły oraz plik/arkusz/wiersz/komórkę słownika. Brak procentu nie jest serializowany jako `0`.

## 4. Testy i odbiór

- Pełna zgodność z v7 po źródłowych wierszach i wynikach: 944 polis; 682/244/18; 1651/481; 257 na 140 polisach.
- Kontrola odwrotna: osobne 83 grupy i ten sam podział dostępnych dat.
- Wszystkie przykłady numerów, kolizje, wielokrotne raty, wieloagentowość i ograniczone aliasy TU.
- Zmiana otrzymanego procentu nie zmienia wyboru reguły; zmiana OFWCA zmienia stawkę tylko zgodnie ze słownikiem.
- Te same dane i wersje dają identyczny wynik biznesowy niezależnie od kolejności plików i wykonania procesów.
- Przypadki bez oceny pozostają opisane, a nie zastąpione domniemaniem zgodności.

Po spełnieniu tych warunków silnik jest gotowy do trwałego wykonywania zadań P06. Liczby wzorca dotyczą tego zestawu danych, nie stanowią limitów aplikacji.
