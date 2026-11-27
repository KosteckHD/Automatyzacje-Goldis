# Ocena UI, UX i działania — Goldis

Data: 22 listopada 2026 r.

## Zakres i metoda

Oceniono osiem etapów procesu sprawdzania OC w przeglądarce, w tym kontrolę danych na ekranie o szerokości 390 px. Testy interfejsu korzystały z danych syntetycznych i zastąpionych odpowiedzi API. Niezależnie uruchomiono testy rzeczywistego API z PostgreSQL 17 i Redis w oddzielnych, tymczasowych kontenerach. Nie uruchamiano portali zewnętrznych ani nie modyfikowano istniejącej lokalnej bazy.

Nie jest to pojedynczy pełny test przeglądarka → rzeczywiste API → rzeczywisty worker. Nie wykonano też obserwacji pracowników firmy ani testu czytnikiem ekranu. Oceny zrozumiałości są wnioskami z przeglądu, które należy potwierdzić z użytkownikami.

## Najważniejsze ustalenia

| Priorytet | Obszar | Dowód i wpływ | Proponowany następny krok |
| --- | --- | --- | --- |
| P1 | Działanie — worker OC | Kontener `goldis-local-worker-1` wielokrotnie się restartuje. Log zwraca `WORKER_PROFILE_ALREADY_IN_USE`; w chwili kontroli licznik wynosił 50 restartów. Przyczyny posiadania blokady nie potwierdzono. | Ustalić właściciela i stan blokady profilu oraz aktywne procesy, a następnie przywrócić usługę zgodnie z bezpieczną procedurą. Nie usuwać blokady w ciemno. |
| P1 | UX — niedostępność rejestru | W kroku REGON widać komunikat o niedostępnym workerze i wyłączonym dostawcy, ale bez jasnej wskazówki, czy pracownik może kontynuować i z kim się skontaktować. Widok syntetyczny: `output/oc-ocena-ui-ux-2026-11-22/03-regon.png`. | Wyjaśnić dostępne działanie zastępcze i kierunek zgłoszenia problemu, osobno dla wyłączonego dostawcy i awarii. |
| P2 | UI — wyszukiwarka w kontroli danych | Pole „Szukaj w danych” ma zmierzoną wysokość 23,84 px przy szerokości okna 1600 i 390 px. Jest mniejsze od sąsiedniego filtra i trudniejsze do dotknięcia. | Ujednolicić rozmiar, obramowanie i odstępy z pozostałymi polami; dodać asercję rozmiaru dla tego konkretnego pola. |
| P2 | UX — tabela na telefonie | Przy szerokości 390 px kolumna „Stan” nie jest widoczna bez poziomego przewijania; wskazówka przewijania jest obecna. Dowód: `output/oc-ocena-ui-ux-2026-11-22/02-validation-mobile.png`. | Rozważyć widok kart lub umieszczenie stanu bliżej nazwy firmy, zachowując dostęp do pozostałych kolumn. Potwierdzić wybór z pracownikiem. |
| P2 | UX — wybór zakresu uruchomienia | Na ekranie wyboru wierszy akcja całego importu jest mocniej wyróżniona niż przejście do podsumowania wybranych firm. Może to utrudniać szybkie rozpoznanie właściwej ścieżki. Dowód: `output/oc-ocena-ui-ux-2026-11-22/05-selection.png`. | Sprawdzić z pracownikiem, który scenariusz jest częstszy; na tej podstawie dostosować hierarchię przycisków i wyjaśnienie zakresu. |
| P3 | Utrzymanie — PostgreSQL | Test modułu API zakończył się powodzeniem, ale wypisał ostrzeżenie biblioteki `pg` o równoległym `client.query()`, którego przyszła główna wersja ma nie obsługiwać. | Ustalić źródło ostrzeżenia i poprawić kolejność zapytań przed aktualizacją biblioteki. |

## Wyniki kontroli działania

- `Test-GoldisDatabase.ps1 -Module app-module` — PASS. W odrębnej bazie i Redis sprawdzono logowanie i wylogowanie, import XLSX, zapis wiersza i audytu, wycofanie zmian przy błędzie audytu, utworzenie zadania wzbogacania, syntetycznego dostawcę rejestru, korektę danych, kolejkę oraz bezpieczną odpowiedź przy niedostępnej bazie i Redis. Komunikaty o odmowie połączenia pojawiły się podczas celowo wywołanych scenariuszy awarii.
- `Test-GoldisDatabase.ps1 -Module run-control` — PASS. Sprawdzono m.in. wstrzymanie, bezpieczne potwierdzenie przez worker, wznowienie, konflikt wersji, ponowienie idempotentne i odzyskiwanie osieroconego zadania.
- `oc-workspace-ui-smoke.cjs` — PASS z syntetycznym API. Osiem ekranów, nawigacja, podsumowanie, odtworzenie wyboru, wstrzymanie i wznowienie, wyniki oraz różne szerokości ekranu.
- `w4-enrichment-ui-smoke.cjs` — PASS z syntetycznym API. Weryfikacja komunikatów i zachowań rejestru, korekt, anulowania, odświeżania i wybranych awarii.
- `run-submission-ui-smoke.cjs` — PASS z syntetycznym API. Wybór zakresu, podsumowanie, potwierdzenie, uruchomienie i sterowanie kolejką.
- Lokalny endpoint gotowości API zwrócił HTTP 200 i `ready`. Nie oznacza to, że worker OC działa prawidłowo.

Zrzuty z bieżącej oceny znajdują się w `output/oc-ocena-ui-ux-2026-11-22/`. W pełnostronicowych zrzutach wykonanych po przewinięciu pozycje przyklejonych nagłówków mogą być artefaktem składania obrazu.

## Następna kolejność

1. Wyjaśnić blokadę profilu i przywrócić worker bez naruszenia aktywnej sesji.
2. Poprawić pole wyszukiwania i sposób prezentacji stanu na telefonie; doprecyzować komunikaty niedostępności rejestru.
3. W odizolowanym środowisku połączyć przeglądarkę z rzeczywistym API i bazą, a potem przejść import i wznowienie pracy bez zewnętrznych portali.
4. Zweryfikować z pracownikiem wybór zakresu, statusy i sytuacje błędne; osobno przeprowadzić test z czytnikiem ekranu.
