# Dawnshift: zasady repozytorium

Dawnshift: budzik na iPada (iPad 7. gen., iPadOS 18) jako strona/PWA na GitHub Pages. Alarm ma zawsze zadzwonić: w słuchawkach Bluetooth, gdy są połączone, inaczej z głośnika iPada.

## Dual-use
Repozytorium jest używane na macOS (MacBook Air M1) i na Linuksie (serwer homelab). Skrypty w `tools/` mają działać na obu systemach: bash + narzędzia dostępne w obu (`node`, `ffmpeg`, `python3`), bez flag specyficznych dla GNU albo BSD.

## Struktura
- `index.html`, `app.css`, `js/`: aplikacja (ES modules, bez budowania).
  - `js/schedule.js`: plan pobudek (from → to, dzienna zmiana `step`, liczba dni wyliczana), czyste funkcje.
  - `js/chart.js`: wykres planu (SVG jako tekst).
  - `js/icons.js`: pikselowe ikony (siatki `#`/`.` → SVG).
  - `js/i18n.js`: wszystkie teksty UI (en domyślny, pl); nowy tekst = klucz w obu słownikach (test pilnuje).
  - `js/score.js`: punkty za pobudki i sen (oceny, idealne dni, seria ×3, zerowanie, odznaki). Zasady punktów zmienia tylko użytkownik
    (obecne: zlecenie użytkownika z 2026-12-13, „prosty, ale satysfakcjonujący system, który nie przysłania kontroli snu”).
  - `js/sounds.js`: syntezowane sygnały, głośność, narastanie (`buildRing`: intro + pętla).
  - `js/engines.js`: wymienne silniki odtwarzania (`loop` = cicha pętla + zegar JS, `webaudio`).
  - `js/store.js`: ustawienia (localStorage), własny dźwięk (IndexedDB), dziennik.
  - `sw.js`: service worker (najpierw sieć, kopia offline).
- `test/`: strona testowa sposobów odtwarzania alarmu w tle (diagnostyka na iPadzie).
- `tests/`: testy jednostkowe (`npm test`, Node 22, strefa Europe/Warsaw).
- `tools/make-hls.sh`: generuje `test/hls/` (wymaga `ffmpeg`, `ffprobe`). `tools/make-icons.py`: ikony (`icons/`, `test/`).

## Wygląd
Wczesny Mac OS / HyperCard, ale na czarnym tle (decyzja użytkownika): 1-bitowe piksele, kwadratowe okna z prążkowanym
paskiem tytułu i ditherowanym cieniem, przyciski z pikselowymi narożnikami (`tools/make-pixels.py` → zmienne w `app.css`),
fonty bitmapowe w `fonts/` (OFL: Jersey 10 jak Chicago, Pixelify Sans jak Geneva, VT323 jak Monaco), własne pikselowe ikony
w `js/icons.js`. Wykresy planu podobają się użytkownikowi: nie zmieniaj ich kształtu.
Dwa ekrany: plan (ustawienie i włączenie planu) i dashboard z kartami Dziś / Punkty / Plan / Dźwięk (pasek na dole).
Status budzika zawsze widoczny w pasku menu. Nie dodawaj kolorów ani ozdobników bez zgody użytkownika.
Obsługa ma być prosta (decyzja użytkownika): plan → start → wieczorem „Idę spać” → rano wpis pobudki (i godziny snu) → punkty → historia. Uruchomiony plan = włączony budzik; bez osobnych przycisków „uzbrój/wyłącz na noc” i bez edycji dni wstecz.
Bez drzemki. Alarm wyłącza się tylko w dwóch krokach na ekranie: „Wstaję!” → „Tak, na pewno wstałem!” (decyzja użytkownika 2026-12-13); przyciski słuchawek go nie wyłączają.

## Praca
- Bez kroku budowania: pliki statyczne. GitHub Pages wdraża workflow `pages.yml` (źródło Pages: „GitHub Actions”):
  `main` → https://jacekkosiba.github.io/dawnshift/, każda inna gałąź → `.../dawnshift/preview/<gałąź>/` (`/` w nazwie → `-`).
  Lokalnie: `tools/build-site.sh` składa to samo do `_site/`.
- Dane w `localStorage` mają klucze z prefiksem ścieżki, żeby podgląd nie mieszał się z wersją główną.
- Punkty i historia użytkownika są nietykalne (prośba użytkownika 2026-12-14): żadna zmiana nie może ich kasować.
  Nowe pola dodawaj w `store.normalize()` (stare zapisy muszą się wczytać, test `tests/store.test.mjs`),
  zakończone plany idą do `archive`, nigdy nie czyść `checkins` bez `archiveCurrent()`.
- Zmiany: gałąź → testy → PR → zielone CI → squash merge.
- Zachowanie dźwięku w tle sprawdza tylko użytkownik na iPadzie: zmiany w odtwarzaniu alarmu scalaj dopiero po jego „OK”.
