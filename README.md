# Dawnshift

Budzik na iPada działający jako strona internetowa (PWA, ikona na ekranie początkowym):

- alarm gra w słuchawkach Bluetooth, nie z głośnika iPada (rozłączenie słuchawek zatrzymuje dźwięk);
- ustawiana głośność, 5 sygnałów albo własny plik, łagodne narastanie, drzemka;
- **plan pobudki**: np. z 10:00 na 7:00, codziennie o 5 min wcześniej (36 dni); dzienna zmiana i czas dojścia są powiązane;
- dashboard włączonego planu: najbliższa pobudka, dzień planu, postęp, wykres, kolejne dni.

- **punkty**: rano zapisujesz realną godzinę pobudki; im bliżej celu, tym więcej punktów, serie idealnych dni ×2/×3,
  5 pudeł z rzędu zeruje wynik, odznaki (zasady w aplikacji i w `js/score.js`).

Język aplikacji: angielski (domyślnie) albo polski, przełącznik EN / PL w nagłówku (`js/i18n.js`).

Zrzuty: [plan](docs/screenshots/plan.png), [dashboard](docs/screenshots/dashboard.png), [punkty](docs/screenshots/punkty.png).

Adresy:
- aplikacja: https://jacekkosiba.github.io/dawnshift/
- test dźwięku w tle: https://jacekkosiba.github.io/dawnshift/test/
- podgląd gałęzi: https://jacekkosiba.github.io/dawnshift/preview/<gałąź>/

Ograniczenie iPadOS: strona nie może sama się obudzić, więc przez noc musi być otwarta i grać cichy dźwięk.
Nie zamykaj jej gestem w górę. Ekran można zablokować, jeśli test (`test/`) to potwierdzi.

Testy: `npm test`.
