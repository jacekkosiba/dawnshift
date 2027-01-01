# Dawnshift: zasady repozytorium

Dawnshift: budzik na iPada (iPad 7. gen., iPadOS 18) jako strona/PWA na GitHub Pages. Alarm ma grać w słuchawkach Bluetooth, nie z głośnika iPada.

## Dual-use
Repozytorium jest używane na macOS (MacBook Air M1) i na Linuksie (serwer homelab). Skrypty w `tools/` mają działać na obu systemach: bash + narzędzia dostępne w obu (`node`, `ffmpeg`, `python3`), bez flag specyficznych dla GNU albo BSD.

## Struktura
- `index.html`: aplikacja (na razie strona startowa).
- `test/`: strona testowa sposobów odtwarzania alarmu w tle (`test/lib.js`: czyste funkcje audio).
- `tests/`: testy jednostkowe (`npm test`, Node 22).
- `tools/make-hls.sh`: generuje `test/hls/` (wymaga `ffmpeg`, `ffprobe`). `tools/make-icons.py`: ikony.

## Praca
- Bez kroku budowania: pliki statyczne. GitHub Pages wdraża workflow `pages.yml` (źródło Pages: „GitHub Actions”):
  `main` → https://jacekkosiba.github.io/dawnshift/, każda inna gałąź → `.../dawnshift/preview/<gałąź>/` (`/` w nazwie → `-`).
  Lokalnie: `tools/build-site.sh` składa to samo do `_site/`.
- Dane w `localStorage` mają klucze z prefiksem ścieżki, żeby podgląd nie mieszał się z wersją główną.
- Backlog: `tasks/ROADMAP.md` (powstanie przy pierwszym refinemencie). Jeden task naraz, każdy w folderze `tasks/NNN-task-name/`.
  Repozytorium jest publiczne: w taskach bez prywatnych danych.
- Zmiany: gałąź → `architecture.md` taska → kod i testy → testy przechodzą → review osobnego agenta → PR → zielone CI
  → test właściciela → squash merge (wdraża się samo). Zmianę samego `tasks/` można scalić bez review i testu.
- Jak właściciel testuje: każdą zmianę przed scaleniem, na iPadzie, pod adresem podglądu gałęzi (wyżej).
- Zachowanie dźwięku w tle sprawdza tylko użytkownik na iPadzie: zmiany w odtwarzaniu alarmu scalaj dopiero po jego „OK”.
