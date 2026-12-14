# Dawnshift

Budzik na iPada działający jako strona internetowa (PWA, ikona na ekranie początkowym):

- obsługa: ustawiasz plan (z celem snu, domyślnie 8 h) → uruchamiasz → wieczorem „Idę spać” → rano wpisujesz, o której wstałeś → zbierasz punkty, serie, odznaki → śledzisz historię;
- uruchomiony plan = włączony budzik (bez osobnego „uzbrajania”); po dzwonieniu sam ustawia się na następny dzień;
- alarm gra w słuchawkach Bluetooth, gdy są połączone, inaczej z głośnika iPada (po rozłączeniu słuchawek dźwięk przechodzi na głośnik);
- ustawiana głośność, 5 sygnałów albo własny plik, łagodne narastanie, bez drzemki;
- wyłączenie alarmu w dwóch krokach: „Wstaję!” → „Tak, na pewno wstałem!” (przyciski na słuchawkach go nie wyłączają);
- **plan pobudki**: np. z 10:00 na 7:00, codziennie o 5 min wcześniej (36 dni); dzienna zmiana i czas dojścia są powiązane;
- dashboard włączonego planu: najbliższa pobudka, dzień planu, postęp, wykres, kolejne dni.

- **punkty** (proste, sen najważniejszy): pobudka 100/60/30/10/0 według spóźnienia, sen 50/25/0 według celu snu;
  idealny dzień = pobudka Idealnie + Wyspany, od 5 idealnych dni z rzędu cała seria ×3; bez kar, tylko 5 pudeł z rzędu
  zeruje wynik; +1000 za dojście do celu; 6 odznak; wpis tylko za dziś (zasady w aplikacji i w `js/score.js`);
- **sen**: przycisk „Idę spać” zapisuje godzinę snu i włącza ekran nocny; rano podpowiada się w polu przy wpisie pobudki;
- historia dni: cel, realna pobudka, ocena, sen, punkty;
- **dane się nie gubią**: zakończony plan trafia do „Poprzednich planów” (wynik i historia), zmiana planu zachowuje wpisy,
  nowa wersja aplikacji czyta stare zapisy, nieczytelny zapis jest odkładany na bok, raz dziennie kopia poprzedniego stanu;
  przycisk „Zapisz kopię” zapisuje plik (np. w iCloud Drive), „Wczytaj kopię” go przywraca;
  pusta wersja główna sama przejmuje dane z podglądu (`/preview/...`) w tej samej przeglądarce.

Język aplikacji: angielski (domyślnie) albo polski, przełącznik EN / PL w nagłówku (`js/i18n.js`).

Wygląd: wczesny Mac OS / HyperCard na czarnym tle: fonty bitmapowe (Jersey 10, Pixelify Sans, VT323; OFL, `fonts/`),
pikselowe ikony (`js/icons.js`), karty Dziś / Punkty / Plan / Dźwięk, status budzika w pasku menu.

Zrzuty: [plan](docs/screenshots/plan.png), [dziś](docs/screenshots/dashboard.png), [punkty](docs/screenshots/punkty.png),
[karta planu](docs/screenshots/karta-plan.png), [dźwięk](docs/screenshots/dzwiek.png), [dzwonienie](docs/screenshots/dzwonienie.png) ([potwierdzenie](docs/screenshots/dzwonienie-potwierdzenie.png)), [noc](docs/screenshots/noc.png), [poprzednie plany](docs/screenshots/poprzednie-plany.png).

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
