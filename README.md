# Dawnshift

Budzik na iPada działający jako strona internetowa (PWA, ikona na ekranie początkowym):

- alarm gra w słuchawkach Bluetooth, nie z głośnika iPada (rozłączenie słuchawek zatrzymuje dźwięk);
- ustawiana głośność, 5 sygnałów albo własny plik, łagodne narastanie, drzemka;
- **cel stopniowy**: np. z 10:00 na 7:00 w 30 dni, codziennie o kilka minut wcześniej.

Adresy:
- aplikacja: https://jacekkosiba.github.io/dawnshift/
- test dźwięku w tle: https://jacekkosiba.github.io/dawnshift/test/
- podgląd gałęzi: https://jacekkosiba.github.io/dawnshift/preview/<gałąź>/

Ograniczenie iPadOS: strona nie może sama się obudzić, więc przez noc musi być otwarta i grać cichy dźwięk.
Nie zamykaj jej gestem w górę. Ekran można zablokować, jeśli test (`test/`) to potwierdzi.

Testy: `npm test`.
