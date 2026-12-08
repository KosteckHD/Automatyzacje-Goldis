# Audyt bezpieczeństwa eksportu pojazdów z wyniku OC

**Wniosek.** Eksport PZU sprawdza uprawnienia do konkretnego wyniku OC, szyfruje zapisany postęp i gotowy plik oraz ogranicza wykonanie do jednej sesji eAgent. Po audycie odzyskiwanie ma limit ponowień, a błąd logowania wstrzymuje kolejne próby. Przed włączeniem produkcyjnym najwyższy priorytet mają limit kosztownych eksportów, rejestrowanie pobrań i sposób przekazywania hasła eAgent.

Przegląd objął API NestJS/Express, interfejs Next.js/React, workera Playwright, Redis, PostgreSQL oraz szablony XLSX. Użyłem wytycznych `security-best-practices` i procedury `performing-web-application-vulnerability-triage`, opierając oceny na prawdopodobieństwie i skutkach w tym przepływie. Dowody pochodzą z przeglądu kodu i testów na danych syntetycznych. Ocena produkcyjnej konfiguracji sieciowej i zachowania rzeczywistego konta eAgent pozostaje otwarta. [Metodyka OWASP](https://community.owasp.org/OWASP_Risk_Rating_Methodology)

## Ryzyko średnie

### 01. Wspólna kolejka bez limitu kosztu na organizację

Potwierdzone w kodzie. Idempotencja obejmuje identyfikator żądania, a baza dopuszcza jedno aktywne zadanie na wynik OC. Globalny limit żądań HTTP działa według adresu IP. Użytkownik z uprawnieniami może jednak zlecać kosztowne eksporty różnych wyników i ponownie uruchamiać zakończone. Obsługa eAgent jest szeregowa dla wszystkich organizacji, a publikacja buduje XLSX w pamięci. Duży wolumen jednej organizacji może zwiększyć czas oczekiwania innych i obciążenie API. Dodane dwugodzinne oczekiwanie kończy się czytelnym statusem, a budżet odzyskiwania zatrzymuje zapętlenie po awarii. Zalecenie obejmuje limit kolejki i pracy na organizację oraz jawny limit rozmiaru eksportu dobrany do rzeczywistych wolumenów. Kod `apps/api/src/features/leads/pzu-vehicle-jobs.service.ts:84`, `apps/api/src/features/leads/pzu-vehicle-jobs.service.ts:173`, `apps/api/src/features/leads/pzu-vehicle-job.repository.ts:14`, `apps/api/src/composition/main.ts:24`.

### 02. Hasło eAgent przekazywane w konfiguracji środowiska kontenera

Potwierdzone w Compose. Hasło trafia do konfiguracji środowiska workera. Zwiększa to liczbę miejsc, w których wartość może się pojawić przy diagnostyce kontenera. Projekt ma już obsługę plików sekretów dla eAgent w skrypcie startowym. Wdrożenie powinno korzystać z `EAGENT_PASSWORD_FILE` i `EAGENT_LOGIN_FILE` oraz ograniczyć dostęp do odczytu tych plików do workera. Kod `compose.yaml:350`, `deploy/docker/load-runtime-secrets.sh:4`. [Sekrety w Docker Compose](https://docs.docker.com/compose/how-tos/use-secrets/)

### 03. Brak trwałego zdarzenia audytowego przy wydaniu pliku

Potwierdzone w kodzie. Baza zapamiętuje, kto zamówił eksport i kto go wznowił. Pobranie gotowego pliku nie tworzy zdarzenia audytowego przypisanego do użytkownika i zadania. Utrudnia to ustalenie, kto otrzymał VIN i inne dane pojazdów. Zalecenie obejmuje rejestrację zamówienia, wznowienia i pobrania z identyfikatorami, wynikiem i czasem operacji, bez numerów rejestracyjnych, VIN i zawartości pliku w metadanych. Kod `apps/api/src/features/leads/pzu-vehicle-jobs.service.ts:84`, `apps/api/src/features/leads/pzu-vehicle-jobs.service.ts:112`, `apps/api/src/features/leads/pzu-vehicle-jobs.service.ts:119`.

## Ryzyko niskie lub zależne od wdrożenia

### 04. Dłuższy okres przechowywania kopii danych pojazdów

Potwierdzone w kodzie. Gotowy XLSX jest zaszyfrowany, a po publikacji zaszyfrowane wyniki pośrednie są usuwane w tej samej transakcji. Wyeksportowane pliki oraz numery rejestracyjne w pozycjach są powiązane z cyklem życia źródła przez klucze z usuwaniem kaskadowym. Brak odrębnego terminu wygaśnięcia gotowych plików i niedokończonych eksportów zwiększa czas, przez który istnieją dodatkowe kopie danych. Zalecenie obejmuje uzgodnienie retencji tych kopii i uwzględnienie ich w polityce kopii zapasowych. Kod `apps/api/src/infrastructure/database/migrations/073-pzu-vehicle-exports.ts:6`, `apps/api/src/infrastructure/database/migrations/073-pzu-vehicle-exports.ts:26`, `apps/api/src/features/leads/pzu-vehicle-job.repository.ts:168`.

### 05. Eksport podstawowy dziedziczy odwołanie do innego skoroszytu

Potwierdzone w strukturze XLSX. `szablon_podstawa.xlsx` zawiera relację do pliku i odwołania zachowane przez generator. Excel może pytać o aktualizację połączeń przy otwieraniu. Szablon PZU sprawdzono oddzielnie i nie znaleziono w nim zewnętrznych linków, połączeń ani projektu VBA. W eksporcie podstawowym warto potwierdzić, czy odwołanie jest wymagane, oraz zachować ustawienia wymagające decyzji przed jego aktualizacją. Kod `apps/api/src/features/leads/basic-vehicle-workbook.ts:11`, `apps/api/src/features/leads/business-leads-vehicles.spec.ts:12`. [Zewnętrzna zawartość w Excelu](https://support.microsoft.com/en-us/office/security-privacy/block-or-unblock-external-content-in-office-documents)

### 06. Wewnętrzny interfejs ufa wspólnemu sekretowi workera

Kontrola istnieje. Endpoint używa weryfikacji tokenu Bearer, dzierżawy i kontroli uprawnień użytkownika, a przykładowy Nginx blokuje prefiks wewnętrzny. Next przekazuje ogólny prefiks API. Ocena ekspozycji zależy od konfiguracji używanej w środowisku docelowym. Przed uruchomieniem warto potwierdzić blokadę wewnętrznych tras na publicznym wejściu i zakres użycia sekretu. Kod `apps/api/src/features/leads/pzu-vehicle-jobs.controller.ts:48`, `apps/api/src/features/results/worker-result.controller.ts:32`, `deploy/nginx/goldis.conf.example:36`, `apps/web/next.config.ts:4`.

## Triage zależności

- **ExcelJS 4.4.0, CVE-2026-128347.** Podatność dotyczy ścieżki obrazów w `WorkbookWriter.addImage`. Eksport PZU używa zwykłego `Workbook`, czyta statyczny szablon i zapisuje wartości komórek. W audytowanym przepływie brak wywołania podatnej funkcji. Kod `apps/api/src/features/leads/pzu-vehicle-export.ts:25`. [Komunikat CVE](https://github.com/advisories/GHSA-jf4h-9vf8-6gmp)
- **uuid 11.1.1, CVE-2026-41907.** Wersja przypięta dla ExcelJS i Sequelize zawiera poprawkę według komunikatu producenta. Identyfikatory nowych eksportów i pozycji powstają przez `node:crypto.randomUUID`. Kod `package.json:107`, `apps/api/src/features/leads/pzu-vehicle-job.repository.ts:1`. [Komunikat CVE](https://github.com/advisories/GHSA-w5hq-g745-h8pq)
- Pełne `npm audit --omit=dev` zakończyło się błędem DNS rejestru npm. Ocena zależności obejmuje wersje zainstalowane lokalnie i wskazane komunikaty, a pełny wynik skanowania pozostaje do potwierdzenia.

## Potwierdzone zabezpieczenia i wyniki testów

- Dostęp do statusu i XLSX jest sprawdzany po stronie serwera dla organizacji, firmy i konkretnego wyniku OC. Uruchomienie i wznowienie wymagają także prawa wykonania oraz tokenu CSRF. Worker ponownie sprawdza status konta oraz dostęp przed pobraniem pozycji i zapisem postępu. Kod `apps/api/src/features/leads/pzu-vehicle-jobs.controller.ts:8`, `apps/api/src/features/leads/pzu-vehicle-jobs.service.ts:76`, `apps/api/src/features/leads/pzu-vehicle-jobs.service.ts:131`.
- PostgreSQL potwierdził idempotencję przy równoczesnym zleceniu, pojedynczą dzierżawę, odrzucanie starej dzierżawy i obcej organizacji oraz blokadę nieaktywnego konta z aktywnym członkostwem. Sprawdziłem również zachowanie postępu po dwóch automatycznych wznowieniach, wstrzymanie po kolejnej utracie dzierżawy, limit oczekiwania, przerwę po błędzie logowania i atomowe wydanie pliku. Migrację `074` sprawdzono na czystym PostgreSQL z pełnym zestawem migracji.
- Osobny Redis uruchomiony z repozytoryjnymi regułami ACL potwierdził przekazanie zadania, odebranie go przez workera, zakończenie pustego zadania, wstrzymanie po braku konfiguracji eAgent i brak dostępu roli rozliczeń do kolejki PZU.
- Testy XLSX potwierdziły obsługę brakujących danych i literałów tekstowych. Test Playwright z symulowanym eAgent potwierdził rozpoznanie braku pojazdu, odrzucenie rejestracji różnej od wyszukiwanej oraz potraktowanie zbyt długiej wartości jako brakującego pola. Test panelu Next.js sprawdził ścieżkę wstrzymania, wznowienia i pobrania na odpowiedziach testowych.
- Kontrola kontraktu HTTP przeszła. Kontrola architektury repozytorium nadal zgłasza 46 wywołań warstwy bazy w `business-leads.service.ts` przy limicie 36. Pomiar pliku z `HEAD` dał ten sam wynik.
