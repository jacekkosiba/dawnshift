# Dawnshift: zasady repozytorium

Dawnshift: budzik na iPada (iPad 7. gen., iPadOS 18) jako strona/PWA na GitHub Pages. Alarm ma grać w słuchawkach Bluetooth, nie z głośnika iPada.

## Dual-use
Repozytorium jest używane na macOS (MacBook Air M1) i na Linuksie (serwer homelab). Skrypty w `tools/` mają działać na obu systemach: bash + narzędzia dostępne w obu (`node`, `ffmpeg`, `python3`), bez flag specyficznych dla GNU albo BSD.

## Struktura
- `index.html`: aplikacja (na razie strona startowa).
- `test/`: strona testowa sposobów odtwarzania alarmu w tle (`test/lib.js`: czyste funkcje audio).
- `tests/`: testy jednostkowe (`npm test`, Node 22).
- `tools/make-hls.sh`: generuje `test/hls/`. `tools/make-icons.py`: ikony.

## Praca
- Bez kroku budowania: pliki statyczne, GitHub Pages z gałęzi `main`.
- Zmiany: gałąź → testy → PR → zielone CI → squash merge.
- Zachowanie dźwięku w tle sprawdza tylko użytkownik na iPadzie: zmiany w odtwarzaniu alarmu scalaj dopiero po jego „OK”.
