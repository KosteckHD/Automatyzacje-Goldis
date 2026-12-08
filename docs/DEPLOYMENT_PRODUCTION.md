# Wdrożenie produkcyjne Goldis

Ta procedura opisuje docelowy wariant: domena kieruje do Nginx na VPS, Nginx kończy TLS i przekazuje ruch wyłącznie do frontendu Next.js na `127.0.0.1`. API, PostgreSQL, Redis, parser i workery nie dostają publicznych portów. Używaj jej dopiero po wybraniu VPS i domeny; przykładowy host `goldis.example.com` nie jest skonfigurowanym adresem.

## 1. Przygotuj wydanie

1. Wydziel czysty commit z kodem, migracjami, testami, konfiguracją Compose i dokumentacją. Nie pakuj `.env*`, katalogu sekretów, eksportów, stagingu, profilu portali ani danych z workspace. Obecnego dużego, zmodyfikowanego workspace nie oznaczaj jako release bez przeglądu plików.
2. Przygotuj obrazy PostgreSQL, Redis, API, workera Playwright, web i commission-engine dla tego samego wydania. Opublikuj je w wybranym registry i zapisz niezmienne referencje `image@sha256:...`. Nie wpisuj digestu testowego ani tagu `latest` do `.env.production`.
3. Wypełnij zaufane identyfikatory builda i digest API (`GOLDIS_BUILD_VERSION`, pełne `GOLDIS_BUILD_COMMIT`, `GOLDIS_IMAGE_DIGEST`) w środowisku kontenera. Manifest wydania ma zawierać digesty wszystkich obrazów, najwyższą migrację, hash `docker/postgres/apply-runtime-grants.sql` oraz wynik testów. Po czystym commicie użyj `npm run release:manifest -- --env /etc/goldis/env.production --output /var/lib/goldis/releases/<wersja>/release-manifest.json`.
4. Zbuduj plik środowiska z `.env.production.example`. Ustaw domenę HTTPS, dozwolony adres proxy `172.30.10.10`, digesty sześciu obrazów, provider `mf-vat`, środowisko MF `production`, `WORKER_LIVE_PORTALS=0` i prawidłową wersję aktywnego klucza. Usuń puste wartości przykładu, których Compose wymaga.
5. Ustaw `GOLDIS_ADMIN_USER` i własne `GOLDIS_ADMIN_PASSWORD` (minimum 15 znaków) w `/etc/goldis/env.production`. Jako root ustaw właściciela `root:root` i tryb `0600` tego pliku. Następnie wygeneruj komplet nowych sekretów i uprawnienia dla kontenerów:

   ```sh
   node deploy/secrets/init-production.cjs /etc/goldis/env.production
   bash deploy/secrets/prepare-linux-permissions.sh /etc/goldis/secrets
   ```

   Katalog sekretów nie może wcześniej istnieć. Skrypt nie nadpisuje kluczy ani nie używa lokalnej bazy. Po niepełnym wykonaniu sprawdź nowo utworzony katalog przed ponowną próbą; nigdy nie usuwaj sekretów istniejącej instalacji. Dane do portali i odzyskiwania hasła są początkowo puste.
6. Wskaż `GOLDIS_SECRETS_DIR=/etc/goldis/secrets`. Plik środowiska zawiera hasło początkowe, więc nie dodawaj go do Git ani nie kopiuj z lokalnego komputera. Bootstrap tworzy konto tylko w pustej tabeli użytkowników i wymusza zmianę hasła przy pierwszym logowaniu; późniejsza edycja `.env` nie zmienia konta w bazie.
7. Zainstaluj wersje Docker Engine/Compose wymagane przez pliki produkcyjne. Przed uruchomieniem sprawdź `docker version`, `docker compose version`, miejsce na dysku oraz dostępność wszystkich digestów.
8. Sprawdź konfigurację przed startem:

   ```sh
   node scripts/validate-production-compose.cjs --env /etc/goldis/env.production
   GOLDIS_SECRETS_DIR=/etc/goldis/secrets docker compose --project-name goldis \
     --env-file /etc/goldis/env.production -f compose.yaml -f compose.production.yaml config --quiet
   ```

   Pierwsza komenda sprawdza digesty, brak buildów/portów publicznych, sieci, proxy i HTTPS. Druga kontroluje rozwiązaną konfigurację Compose.

## 2. Przygotuj domenę i HTTPS

1. Ustaw rekordy A/AAAA domeny na VPS. Otwórz przychodzący SSH zgodnie z portem administracyjnym oraz TCP 80/443; nie wystawiaj portów 3001, 3010, 3022, 5432 ani 6379. Sprawdź też reguły IPv6 i zaporę hosta. Zweryfikuj SSH przed odrzuceniem pozostałych reguł.
2. Zainstaluj Nginx i klienta ACME. Najpierw opublikuj tymczasowy vhost HTTP, który obsługuje wyłącznie `/.well-known/acme-challenge/` z `/var/www/letsencrypt`. Uzyskaj certyfikat dla wybranej domeny, a następnie wpisz tę domenę do `deploy/nginx/goldis.conf.example` i ustaw ścieżki certyfikatu.
3. Skopiuj pełny plik Nginx do konfiguracji hosta i wykonaj `nginx -t`. Po poprawnym teście przeładuj usługę. Włącz automatyczne odnawianie certyfikatu i monitoruj jego termin ważności.
4. Zachowaj `proxy_set_header X-Forwarded-For $remote_addr`, `Forwarded ""`, ograniczenie 20 MiB i blokadę `/api/internal/`. Nginx ma być jedynym publicznym wejściem; adres frontendowego kontenera musi nadal zgadzać się z `TRUST_PROXY_IPS`.

## 3. Uruchom aplikację bez automatów live

1. Na nowym VPS przenieś wyłącznie kod wydania i konfigurację, bez dumpów bazy, backupów, wolumenów, katalogów eksportów, stagingu i profili. Pierwszy start wykonaj w nowym projekcie Compose:

   ```sh
   bash deploy/first-start.sh /etc/goldis/env.production goldis
   ```

   Skrypt odmawia startu, jeśli istnieją kontenery lub wolumeny projektu; niczego nie usuwa. Uruchom go tylko raz, przy braku innych równoczesnych operacji Compose. Compose tworzy nowe wolumeny, wykonuje migracje schematu i tworzy administratora. Nie odtwarzaj starego backupu, bo zawierałby stare leady. Przy kolejnych uruchomieniach i aktualizacjach stosuj zwykłe `docker compose ... up -d`, zachowując istniejące wolumeny i sekrety. Nie ustawiaj live na `1` w tym kroku.
2. Sprawdź `docker compose ... ps`, readiness, logi z kodami błędów oraz zajęte porty. Logi muszą pozostać bez haseł, OTP, PESEL-u, cookies i treści odpowiedzi portalu.
3. Sprawdź lokalnie `https://<domena>/`, logowanie, zmianę hasła, role, upload syntetycznego pliku, pobranie syntetycznego wyniku oraz `/api/health/ready`. Uruchom `node scripts/runtime-check.cjs` z `GOLDIS_RUNTIME_BASE_URL=https://<domena>` i oczekiwanym providerem `mf-vat`.
4. Z hosta potwierdź, że tylko Nginx nasłuchuje publicznie. Frontend powinien być związany z loopback; publiczny request na `/api/internal/`, API, parser, DB i Redis ma być niedostępny.
5. Wykonaj test backupu, walidację pliku i odtworzenie do oddzielnego projektu/nowych wolumenów według `deploy/backup/README.md`. Nie uznawaj szyfrowania samego pliku za sprawdzone odtworzenie.
6. Wykonaj odbiór funkcji MF VAT i syntetyczne scenariusze automatyzacji. Pozostaw portal-workera bez logowania live, dopóki nie zakończy się nadzorowany odbiór kont i akcji nieodwracalnych.

## 4. Odbiór live

Włącz `WORKER_LIVE_PORTALS=1` dopiero dla zatwierdzonego, ograniczonego zakresu. Najpierw sprawdź osobno sukces, brak osoby, brak PESEL, brak polis, niejednoznaczność, SMS poprawny/wygasły, timeout i wznowienie z checkpointu. Nigdy nie wznawiaj niepewnego zapisu/UFG przez ręczne ustawienie statusu lub usunięcie checkpointu. Zwiększaj partię po pomiarze czasu, RAM, CPU i wolnego dysku; każdy odbiór zapisz przy konkretnym commicie i digestach.

VPS, DNS, certyfikat, konto registry, sekrety produkcyjne, live portale i alarmowy kanał operatora nie są obecnie skonfigurowane. Procedura nie oznacza, że produkcja została uruchomiona.
