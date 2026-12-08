# Goldis — raport weryfikacji UI, UX i przepływów

Data: 22 listopada 2026 r.

## Zakres i sposób weryfikacji

Weryfikację wykonano lokalnie w przeglądarce Playwright na danych syntetycznych i odpowiedziach API zastąpionych scenariuszami testowymi. Nie uruchamiano zadań w zewnętrznych portalach ani nie korzystano z danych produkcyjnych. Zrzuty służą ocenie rzeczywistego kodu interfejsu z danymi testowymi, a nie zachowania produkcyjnych integracji.

Porównano widoki ze zrealizowanym kierunkiem makiet, ze szczególną uwagą na osiem etapów sprawdzania OC, administrację, dziennik, logowanie i nawigację mobilną. Sprawdzono zachowanie na szerokościach od 320 do 1920 px, zależnie od scenariusza, oraz wybrane interakcje klawiaturą, w tym pułapkę fokusu i zamykanie menu mobilnego. To nie jest pełny audyt dostępności WCAG ani test z czytnikiem ekranu.

## Wprowadzone poprawki

- Przywrócono czytelny kontrast przycisków wyboru wierszy, sterowania kolejką i otwierania zadań w procesie OC; wyróżniono aktualnie wybrany sposób wyboru.
- Poprawiono kontrast aktywnej sekcji, przycisków, komunikatu powodzenia i oznaczenia priorytetu w administracji.
- Ułożono filtry kolejki interwencji pionowo na wąskich ekranach, aby pola miały użyteczną szerokość.
- Poprawiono widoczność przycisku zamknięcia menu mobilnego oraz tło wpisów dziennika audytu.
- Uaktualniono testy do obecnych nazw przycisków i struktury ekranów; dodano kontrole kontrastu wybranych elementów i szerokości filtrów. Zrzut logowania wykonywany jest po zdekodowaniu logo.

## Wyniki testów

Produkcyjna kompilacja `npm run build -w @goldis/web` zakończyła się powodzeniem. Następujące testy przeglądarkowe zakończyły się wynikiem pozytywnym:

| Scenariusz | Sprawdzony zakres |
| --- | --- |
| `oc-workspace-ui-smoke.cjs` | Osiem etapów OC, wybór i odtworzenie szkicu, podsumowanie przed startem, kolejka, wstrzymanie i wznowienie, wyniki, eksport i kontrast wybranych kontrolek. |
| `run-submission-ui-smoke.cjs` | Syntetyczne przygotowanie i uruchomienie partii, potwierdzenia, kontrola duplikatów i uprawnień. |
| `w4-enrichment-ui-smoke.cjs` | Uzupełnianie danych, historia, anulowanie, odzyskiwanie po błędach oraz różne rozmiary ekranu. |
| `manager-ui-smoke.cjs`, `lead-ui-smoke.cjs` | Nawigacja i zakres danych pracownika i menedżera, dostęp do narzędzi oraz widoki mobilne. |
| `review-ui-smoke.cjs` | Kolejka weryfikacji, decyzje, konflikty i widok operatora. |
| `tool-grants-ui-smoke.cjs` | Warianty uprawnień, nawigacja mobilna, fokus w dialogu i kontrast przycisku zamknięcia. |
| `admin-ui-smoke.cjs` | Uprawnienia, sesje, przydziały, potwierdzenia, konflikty wersji, odzyskiwanie po błędzie usługi, filtry i układ mobilny. |
| `audit-ui-smoke.cjs`, `history-ui-smoke.cjs`, `deletion-history-ui-smoke.cjs` | Dostęp według roli, filtrowanie, historia przeglądarki oraz syntetyczne scenariusze podglądu i usuwania. |
| `ui-polish-smoke.cjs` | Przewijanie i zwijanie bocznej nawigacji, dopasowanie do wysokości okna, czyszczenie filtrów i wybrane kontrole czytelności. |

Testy OC, uprawnień i menu, administracji, audytu oraz bocznej nawigacji ponowiono po ostatniej serii poprawek. Pozostałe scenariusze przeszły przed tą serią; ostatnie zmiany dotyczyły stylów i testów.

## Materiały

- Zrzuty ośmiu etapów OC po poprawkach: `output/oc-weryfikacja-2026-11-22-po/`.
- Zrzuty logowania, administracji, audytu i menu na komputerze oraz telefonie: `output/ui-weryfikacja-2026-11-22-po/`.
- Pierwotne zrzuty porównawcze: `output/oc-weryfikacja-2026-11-22/` i `output/ui-weryfikacja-2026-11-22/`.

Pełnostronicowe zrzuty wykonane po przewinięciu mogą pokazywać przyklejone nagłówki lub link pominięcia treści w miejscu wynikającym ze sposobu składania obrazu przez przeglądarkę. Do oceny tych elementów należy używać również widoku bieżącego okna.

## Granice wyników

Zastąpione odpowiedzi API pozwalają sprawdzić reakcje interfejsu, ale nie dowodzą poprawności produkcyjnej autoryzacji, danych ani integracji z zewnętrznymi serwisami. Przed wdrożeniem wskazana jest osobna weryfikacja w środowisku testowym z rzeczywistym backendem, a następnie przejście kluczowych scenariuszy z pracownikiem firmy oraz test dostępności z czytnikiem ekranu.
