# Analiza PZU — 01.06–30.09.2026

## Zakres i metoda

Analiza obejmuje 478 pozycji PZU dla 167 polis z wyniku referencyjnego v7. Porównano je z wynikiem ostatniej analizy wykonanej w aplikacji: 478 pozycji PZU jest zgodnych co do numeru, ryzyka, osoby, daty, rodzaju wyniku, wariantu sprzedaży, stawek i powodu (porównanie zbioru z uwzględnieniem krotności). Symulacje poniżej działają na kopii pozycji; nie zmieniono słownika, danych ani reguł aplikacji.

Jednostką są wiersze rozliczenia, nie polisy. Raportowany procent opisuje stawkę w pliku ASF, a nie niezależnie potwierdzoną stawkę należną. Stawki ze słownika klientki pochodzą z pliku zaimportowanego 05.11.2026 i nie mają potwierdzonych dat obowiązywania. Zgodność testowanej reguły z tym samym zbiorem, na którym powstała hipoteza, nie jest dowodem prawidłowości umownej.

## Obecne wyniki PZU

| Kategoria | Liczba wierszy |
|---|---:|
| Zgodne ze słownikiem | 158 |
| Rozbieżne ze słownikiem | 233 |
| Bez oceny | 87 |

Z 87 pozycji bez oceny 74 dotyczą możliwego pakietu OC/AC, a 13 zwrotu, korekty lub niepozytywnego inkasa. Te drugie pozostawiono poza symulacją zmiany stawek.

| Ryzyko w ASF | Liczba | Ocena obecna | Wzór w raporcie |
|---|---:|---|---|
| PZU Doradca, PZU Firma | 32 | 29 rozbieżnych, 3 bez oceny | 25% we wszystkich 32; daty wystawienia czerwiec–lipiec |
| PZU Auto OC | 128 | 89 rozbieżnych, 39 bez oceny | 106 × 10%, 22 × 15% |
| PZU Auto AC | 46 | 9 rozbieżnych, 37 bez oceny | 46 × 15% |
| PZU Dom Assistance | 14 | 13 rozbieżnych, 1 bez oceny | 14 × 25% |
| PZU Dom Nieruchomości | 42 | 40 rozbieżnych, 2 bez oceny | 42 × 25% |
| PZU Dom Ruchomości Pozostałe | 25 | 24 rozbieżnych, 1 bez oceny | 25 × 25% |
| PZU Pomoc w Drodze | 66 | 65 zgodnych, 1 bez oceny | 66 × 15%; 65 porównano do 15% w słowniku |

Produkt zapisany w ASF jako „PZU Dom Ruchomości Pozostałe” może być pozycją, którą opisano jako „PZU Dom nieruchomości pozostałe”; podobieństwo nazwy wymaga potwierdzenia.

Słownik Maćka: OC nowe/wznowienie 11%/6% (PZU!E18/E19); AC 11%/11% (E8/E9); HOME 27%/16% (E14/E15); DORADCA 27,5%/16% (E10/E11); OC+AC+NNW 18%/14% (E16/E17); Pomoc w Drodze 15% (E73). HOME i Doradca/Firma to mapowania silnika — źródło nie potwierdza, że każda podpozycja ASF musi podlegać tej samej stawce.

## Czy widać zmianę w czasie?

W danych według miesiąca wystawienia CRM (pozycje, nie polisy):

| Miesiąc | Auto OC: 10% / 15% | Auto AC: 15% | PZU Dom: 25% | Doradca/Firma: 25% |
|---|---:|---:|---:|---:|
| Czerwiec | 29 / 11 | 17 | 56 | 15 |
| Lipiec | 41 / 5 | 14 | 12 | 17 |
| Sierpień | 19 / 3 | 7 | 21 | 0 |
| Wrzesień | 17 / 3 | 8 | 19 | 0 |

Oba procenty OC występują w każdym miesiącu, a 15% AC i 25% Dom w każdym miesiącu z tabeli. Dane nie wskazują zatem wyraźnego momentu zmiany w czerwcu–wrześniu. Nie wykluczają innych warunków ani zmiany poza tym przedziałem. Dla Doradca/Firma brak pozycji z sierpnia i września, więc nie można dla nich ocenić tych miesięcy. Miesiąc dotyczy daty wystawienia CRM, niekoniecznie daty zawarcia umowy, inkasa lub naliczenia.

## Hipotezy pakietowe — 74 wiersze z 35 polis

Silnik wstrzymuje ocenę OC lub AC, jeżeli wykryje oba ryzyka przy polisie albo oznaczenie pakietu. Nie wymaga obecności NNW, choć pozycja słownika nazywa się „OC + AC + NNW”. W sprawdzanych wierszach 72 z 74 mają NNW gdzieś w przypisanych do polisy pozycjach; nie dowodzi to, że dotyczy tej samej raty lub pakietu.

| Hipoteza zastosowana do 74 wierszy bez oceny | Zgodne | Rozbieżne | Zastrzeżenie |
|---|---:|---:|---|
| Stawka słownika pakietu: nowe 18%, wznowienie 14% dla każdego wiersza OC/AC | 0 | 74 | Bez potwierdzenia, że stawkę pakietu można przypisać każdej składowej. |
| 15% dla całego OC i AC | 57 | 17 | Nie uwzględnia odmiennych wierszy OC. |
| OC 10%, AC 15% dla wszystkich | 53 | 21 | Nie uwzględnia wierszy OC z jawnym pakietem. |
| Gdy grupa ASF zawiera „pakiet”: OC i AC po 15%; w pozostałych: OC 10%, AC 15% | 74 | 0 | Dopasowanie do obserwacji w tym samym zbiorze; nie potwierdza należności ani tego, że brak słowa „pakiet” oznacza brak pakietu. |

W grupie jawnie oznaczonej jako pakiet było 42 wiersze OC/AC (21 polis), wszystkie z raportowanym 15%. W pozostałych 32 wierszach nie było słowa „pakiet”: 17 OC miało 10%, 15 AC miało 15%. Grupy 21 i 15 polis nie są rozłączne — jedna polisa może mieć wiersze o różnych oznaczeniach.

## Pozostałe warianty symulacji

Stawki zmieniano tylko dla pozycji już ocenionych. Nie zmieniano 87 pozycji bez oceny ani danych innych TU.

| Hipoteza dla ocenionych pozycji PZU | Zgodne PZU | Rozbieżne PZU | Bez oceny PZU |
|---|---:|---:|---:|
| Obecny słownik | 158 | 233 | 87 |
| Auto OC = 10% | 247 | 144 | 87 |
| Auto OC = 10%, Auto AC = 15% | 256 | 135 | 87 |
| Dodatkowo PZU Dom = 25%, Doradca/Firma = 25% | 387 | 4 | 87 |

Ostatni wariant zmienia 229 wcześniej rozbieżnych wierszy PZU na zgodne; cztery pozostałe dotyczą „PZU Firma – ogień i inne żywioły”: słownik 18%, raport 16%. W całym wyniku byłoby 28 rozbieżnych wierszy zamiast 257, przy niezmienionych 481 bez oceny. Jeśli dodatkowo zastosować czwartą hipotezę pakietową, 74 bez oceny przeszłoby do zgodnych, a liczba bez oceny spadłaby do 407. To wyłącznie arytmetyczna symulacja na już uzyskanych danych, nie nowy przebieg silnika ani potwierdzone reguły.

## Wniosek do zatwierdzenia

Nie ma podstaw, by samodzielnie zmieniać stawki: hipotezy wykorzystują procenty z tych samych raportów, które mają być kontrolowane. Poprosić klientkę o historyczne warunki prowizyjne dla czerwca–września 2026, w szczególności: 10% OC i 15% AC z rozróżnieniem jawnego pakietu, sposób stosowania 18%/14% dla OC+AC+NNW, 25% dla podpozycji Dom i Doradca/Firma, znaczenie dat obowiązywania oraz interpretację korekt. Po potwierdzeniu przetestować reguły na innych miesiącach lub niezależnych polisach; zachować rozróżnienie stawek oczekiwanych od zaobserwowanych.
