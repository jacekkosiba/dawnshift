# Dawnshift

Budzik na iPada działający jako strona internetowa (PWA, ikona na ekranie początkowym):

- obsługa: ustawiasz plan → uruchamiasz → codziennie rano wpisujesz, o której wstałeś → zbierasz punkty, serie, odznaki → śledzisz historię;
- uruchomiony plan = włączony budzik (bez osobnego „uzbrajania”); po dzwonieniu sam ustawia się na następny dzień;
- alarm gra w słuchawkach Bluetooth, gdy są połączone, inaczej z głośnika iPada (po rozłączeniu słuchawek dźwięk przechodzi na głośnik);
- ustawiana głośność, 5 sygnałów albo własny plik, łagodne narastanie, drzemka;
- **plan pobudki**: np. z 10:00 na 7:00, codziennie o 5 min wcześniej (36 dni); dzienna zmiana i czas dojścia są powiązane;
- dashboard włączonego planu: najbliższa pobudka, dzień planu, postęp, wykres, kolejne dni.

- **punkty**: rano zapisujesz realną godzinę pobudki; im bliżej celu, tym więcej punktów, serie idealnych dni ×2/×3,
  dzień bez wpisu −20, 5 pudeł z rzędu zeruje wynik, odznaki; wpis tylko za dziś (zasady w aplikacji i w `js/score.js`);
- historia dni: cel, realna pobudka, ocena, punkty.

Język aplikacji: angielski (domyślnie) albo polski, przełącznik EN / PL w nagłówku (`js/i18n.js`).

Wygląd: wczesny Mac OS / HyperCard na czarnym tle: fonty bitmapowe (Jersey 10, Pixelify Sans, VT323; OFL, `fonts/`),
pikselowe ikony (`js/icons.js`), karty Dziś / Punkty / Plan / Dźwięk, status budzika w pasku menu.

Zrzuty: [plan](docs/screenshots/plan.png), [dziś](docs/screenshots/dashboard.png), [punkty](docs/screenshots/punkty.png),
[karta planu](docs/screenshots/karta-plan.png), [dźwięk](docs/screenshots/dzwiek.png), [dzwonienie](docs/screenshots/dzwonienie.png).

Adresy:
- aplikacja: https://jacekkosiba.github.io/dawnshift/
- test dźwięku w tle: https://jacekkosiba.github.io/dawnshift/test/
- podgląd gałęzi: https://jacekkosiba.github.io/dawnshift/preview/<gałąź>/

Ograniczenie iPadOS: strona nie może sama się obudzić, więc przez noc musi być otwarta i grać cichy dźwięk.
Użytkownik w nocy słucha YouTube i „Dźwięków w tle”. Przy zablokowanym iPadzie YouTube przejmuje dźwięk i iPad usypia stronę
(test nocny A–D, 2026-12-13), dlatego **na noc ekran zostaje włączony** (Wake Lock, przycisk „Dobranoc”, najlepiej z „Dostępem z przewodnikiem”).
Cisza gra w sesji „ambient” (miesza się z YouTube), dzwonienie w sesji „playback” (słuchawki, bez nich głośnik).
Gdy iPadOS zatrzyma dźwięk (np. po ponownym otwarciu), aplikacja pokazuje „Budzik wyłączony”: wystarczy dotknąć ekranu.

Testy: `npm test`.
