# Dawnshift

Budzik na iPada działający jako strona internetowa (PWA, ikona na ekranie początkowym):

- alarm gra w słuchawkach Bluetooth, nie z głośnika iPada (rozłączenie słuchawek zatrzymuje dźwięk);
- ustawiana głośność, 5 sygnałów albo własny plik, łagodne narastanie, drzemka;
- **plan pobudki**: np. z 10:00 na 7:00, codziennie o 5 min wcześniej (36 dni); dzienna zmiana i czas dojścia są powiązane;
- dashboard włączonego planu: najbliższa pobudka, dzień planu, postęp, wykres, kolejne dni.

Adresy:
- aplikacja: https://jacekkosiba.github.io/dawnshift/
- test dźwięku w tle: https://jacekkosiba.github.io/dawnshift/test/
- podgląd gałęzi: https://jacekkosiba.github.io/dawnshift/preview/<gałąź>/

Ograniczenie iPadOS: strona nie może sama się obudzić, więc przez noc musi być otwarta i grać cichy dźwięk.
Nie zamykaj jej gestem w górę. Ekran można zablokować, jeśli test (`test/`) to potwierdzi.

Testy: `npm test`.
