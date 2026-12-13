// Teksty aplikacji: angielski (domyślny) i polski.
// t(key, params) podstawia {nazwa}; wartości-funkcje dostają params (odmiana liczebników).
// Teksty z HTML: atrybuty data-i18n (textContent) i data-i18n-html (zaufany HTML ze słownika).

export const LANGS = ['en', 'pl'];
export const DEFAULT_LANG = 'en';

const en = {
  // ogólne
  cancel: 'Cancel',
  delete: 'Delete',
  min: '{n} min',
  daysWord: ({ n }) => (n === 1 ? 'day' : 'days'),
  nDays: ({ n }) => `${n} ${n === 1 ? 'day' : 'days'}`,
  afterDays: ({ n }) => (n === 1 ? 'after 1 day' : `after ${n} days`),
  today: 'today',
  tomorrow: 'tomorrow',
  inHM: 'in {h} h {m} min',
  inM: 'in {m} min',

  // ekran planu
  newPlan: 'New wake-up plan',
  changePlan: 'Change plan',
  fromNow: 'I wake up now at',
  fromStart: 'Plan starts at',
  to: 'I want to wake at',
  step: 'Daily change',
  stepNote: 'minutes a day · suggested 5',
  days: 'Time to goal',
  start: 'First day',
  dayByDay: 'Day-by-day plan',
  startPlan: 'Start plan',
  savePlan: 'Save plan',
  crossesMidnight: 'The plan crosses midnight. Set both times on the same morning.',
  summaryFixed: 'Fixed wake-up at <b>{to}</b> every day from {date}.',
  summary: 'From <b>{from}</b> to <b>{to}</b>: every day <b>{step} min</b> {dir}.<br>Goal: {date}, {after}.',
  earlier: 'earlier',
  later: 'later',

  // dashboard: pobudka
  alarmOn: 'Alarm on',
  alarmOnHint: "At night leave Dawnshift open on the screen and don't lock the iPad: the screen stays on. With headphones connected the alarm rings in them, otherwise from the speaker.",
  nightMode: 'Good night',
  nightTip: 'Plug in the charger and turn the brightness down. To be sure the screen never turns off: Settings → Display & Brightness → Auto-Lock → Never.',
  p_screenLock: "The app can't keep the screen on. If the screen turns off, the alarm won't ring: set Settings → Display & Brightness → Auto-Lock → Never.",
  nightAlarm: 'Alarm {t}',
  nightExit: 'Tap to exit',
  alarmOff: 'Alarm off. Tap anywhere to turn it on.',
  alarmOffShort: 'Alarm off',
  tabToday: 'Today',
  p_alarmOff: 'The system stopped the alarm sound. Tap anywhere to turn it back on.',
  todayEntry: 'Today: up at {wake} · {tier} {pts}',
  change: 'Change',
  history: 'History',
  histDate: 'Day',
  histTarget: 'Target',
  histWoke: 'Up at',
  histPoints: 'Points',
  historyAll: 'All days',
  todaysWake: "Today's wake-up",
  checkinTarget: 'Good morning! Today\'s target was {t}. When did you get up?',
  wokeSave: 'Save',
  nextWake: 'Next wake-up',
  mediaArtist: 'Wake-up at {t}',

  // punkty
  points: 'Points',
  score: 'Score',
  streak: 'Streak',
  misses: 'Misses in a row',
  missesNote: '5 resets the score',
  best: 'Best',
  bestThis: 'this plan',
  bestPrev: 'previous plans',
  streakNoteBase: 'boost ×2 from 3 days',
  streakNote: ({ m, n }) => (n ? `boost ×${m} · ×3 in ${n}` : `boost ×${m}`),
  scoreFrom: 'Points count from the first day of the plan ({date}).',
  noEntries: 'No entries yet. In the morning, log when you got up.',
  tier_perfect: 'Perfect',
  tier_close: 'Close',
  tier_fair: 'Fair',
  tier_poor: 'Poor',
  tier_miss: 'Miss',
  tier_none: 'No entry',
  badge_first: 'First entry',
  badge_run3: '3 perfect in a row',
  badge_run5: '5 perfect in a row',
  badge_week: 'A week without a miss',
  badge_ten: '10 perfect days',
  badge_goal: 'Goal reached',
  rules: 'Scoring rules',
  rulesIntro: 'Each day, log when you actually got up (today only). What counts is how late you were against the day\'s target; up to 15 min early counts as on time.',
  rulesStreak: 'Boost for a perfect streak: from the 3rd day the whole streak counts ×2, from the 5th day ×3 (retroactively). Reaching the goal: +300 once.',
  rulesReset: 'Penalty: each miss −20. 5 misses in a row reset the score to 0. A day without an entry counts as a miss.',

  // dashboard: plan
  plan: 'Plan',
  day: 'Day',
  dayStart: 'Start',
  daysToGoal: ({ n }) => `${n} ${n === 1 ? 'day' : 'days'} to goal`,
  ofN: 'of {n}',
  goalReached: 'goal reached',
  planStarts: 'plan starts {date}',
  fixedTime: 'fixed time',
  statStart: 'Start',
  statNow: 'Now',
  statGoal: 'Goal',
  statChange: 'Change',
  dashFixed: 'Wake-up every day at {t}.',
  dashDone: 'Plan finished. The alarm stays at {t}.',
  dashEnds: 'Plan ends: {date}. After that the alarm stays at {t}.',
  endPlan: 'End plan',
  confirmEnd: 'End the plan? The alarm will be disarmed.',
  chartDay: 'day {n}',
  chartDaily: 'every day',

  // dźwięk
  sound: 'Sound',
  signal: 'Sound',
  preview: 'Preview',
  ownFile: 'Own file',
  choose: 'Choose…',
  own: 'Own: {name}',
  volume: 'Volume',
  volumeHint: "This is a share of the iPad's volume: keep the iPad volume buttons at a steady level and set the alarm volume here.",
  fade: 'Gentle 30 s fade-in',
  snooze: 'Snooze',
  maxRing: 'Ring at most',
  sound_chime: 'Chimes',
  sound_gentle: 'Gentle melody',
  sound_birds: 'Birds',
  sound_beep: 'Beeps',
  sound_bell: 'Alarm bell',

  // zaawansowane
  advanced: 'Advanced',
  playback: 'Playback',
  engine_loop: 'Silent loop + timer (method 2)',
  engine_webaudio: 'Web Audio (method 3)',
  copyLog: 'Copy log',
  clearLog: 'Clear',
  soundTest: 'Sound test',

  // dzwonienie
  goodMorning: 'Good morning',
  ringDay: 'Day {i} of {n}',
  snoozeN: 'Snooze {n} min',
  stop: 'Turn off',

  // problemy
  p_cantPlay: "Can't play sound ({err}).",
  p_error: 'Playback error ({err}).',
  p_missedAsleep: "The {t} alarm didn't ring: the iPad put the app to sleep.",
  p_fileTooBig: 'The file is too large (max 40 MB). Choose a shorter sound.',
  p_fileError: "Couldn't load the file ({err}).",
  p_fileEmpty: 'the file is empty or silent',
  p_rearmSound: 'New sound set. Tap the screen once to use it for the alarm.',
  p_copy: "Couldn't copy the log.",
};

const pl = {
  cancel: 'Anuluj',
  delete: 'Usuń',
  min: '{n} min',
  daysWord: ({ n }) => (n === 1 ? 'dzień' : 'dni'),
  nDays: ({ n }) => `${n} ${n === 1 ? 'dzień' : 'dni'}`,
  afterDays: ({ n }) => (n === 1 ? 'po 1 dniu' : `po ${n} dniach`),
  today: 'dziś',
  tomorrow: 'jutro',
  inHM: 'za {h} h {m} min',
  inM: 'za {m} min',

  newPlan: 'Nowy plan pobudki',
  changePlan: 'Zmiana planu',
  fromNow: 'Teraz wstaję o',
  fromStart: 'Start planu o',
  to: 'Chcę wstawać o',
  step: 'Dzienna zmiana',
  stepNote: 'minut dziennie · sugerowane 5',
  days: 'Czas dojścia',
  start: 'Pierwszy dzień',
  dayByDay: 'Plan dzień po dniu',
  startPlan: 'Włącz plan',
  savePlan: 'Zapisz plan',
  crossesMidnight: 'Plan przechodzi przez północ. Ustaw obie godziny tego samego poranka.',
  summaryFixed: 'Stała pobudka o <b>{to}</b> codziennie od {date}.',
  summary: 'Od <b>{from}</b> do <b>{to}</b>: codziennie o <b>{step} min</b> {dir}.<br>Cel: {date}, {after}.',
  earlier: 'wcześniej',
  later: 'później',

  alarmOn: 'Budzik włączony',
  alarmOnHint: 'Na noc zostaw Dawnshift otwarty na ekranie i nie blokuj iPada: ekran nie zgaśnie. Gdy słuchawki są połączone, alarm dzwoni w nich, inaczej z głośnika.',
  nightMode: 'Dobranoc',
  nightTip: 'Podłącz ładowarkę i przyciemnij ekran. Żeby ekran na pewno nie zgasł: Ustawienia → Ekran i jasność → Autoblokada → Nigdy.',
  p_screenLock: 'Aplikacja nie może utrzymać włączonego ekranu. Jeśli ekran zgaśnie, alarm nie zadzwoni: ustaw Ustawienia → Ekran i jasność → Autoblokada → Nigdy.',
  nightAlarm: 'Budzik {t}',
  nightExit: 'Dotknij, żeby wyjść',
  alarmOff: 'Budzik wyłączony. Dotknij ekranu, żeby go włączyć.',
  alarmOffShort: 'Budzik wyłączony',
  tabToday: 'Dziś',
  p_alarmOff: 'System zatrzymał dźwięk budzika. Dotknij ekranu, żeby go włączyć ponownie.',
  todayEntry: 'Dziś: wstałeś o {wake} · {tier} {pts}',
  change: 'Zmień',
  history: 'Historia',
  histDate: 'Dzień',
  histTarget: 'Cel',
  histWoke: 'Wstałeś',
  histPoints: 'Punkty',
  historyAll: 'Wszystkie dni',
  todaysWake: 'Dzisiejsza pobudka',
  checkinTarget: 'Dzień dobry! Dzisiejszy cel to {t}. O której wstałeś?',
  wokeSave: 'Zapisz',
  nextWake: 'Następna pobudka',
  mediaArtist: 'Pobudka o {t}',

  points: 'Punkty',
  score: 'Wynik',
  streak: 'Seria',
  misses: 'Pudła z rzędu',
  missesNote: '5 zeruje wynik',
  best: 'Rekord',
  bestThis: 'w tym planie',
  bestPrev: 'z poprzednich planów',
  streakNoteBase: 'bonus ×2 od 3 dni',
  streakNote: ({ m, n }) => (n ? `bonus ×${m} · ×3 za ${n}` : `bonus ×${m}`),
  scoreFrom: 'Punkty liczą się od pierwszego dnia planu ({date}).',
  noEntries: 'Brak wpisów. Rano zapisz, o której wstałeś.',
  tier_perfect: 'Idealnie',
  tier_close: 'Blisko',
  tier_fair: 'Nieźle',
  tier_poor: 'Słabo',
  tier_miss: 'Pudło',
  tier_none: 'Brak wpisu',
  badge_first: 'Pierwszy wpis',
  badge_run3: 'Seria 3 × idealnie',
  badge_run5: 'Seria 5 × idealnie',
  badge_week: 'Tydzień bez pudła',
  badge_ten: '10 idealnych dni',
  badge_goal: 'Cel osiągnięty',
  rules: 'Zasady punktów',
  rulesIntro: 'Codziennie zapisz, o której naprawdę wstałeś (tylko dzisiejszy dzień). Liczy się spóźnienie względem celu dnia; pobudka do 15 min przed celem liczy się jak o czasie.',
  rulesStreak: 'Bonus za serię idealnych dni: od 3. dnia cała seria liczy się ×2, od 5. dnia ×3 (także wstecz). Dojście do celu: jednorazowo +300.',
  rulesReset: 'Kara: każde pudło −20. 5 pudeł z rzędu zeruje wynik. Dzień bez wpisu liczy się jak pudło.',

  plan: 'Plan',
  day: 'Dzień',
  dayStart: 'Start',
  daysToGoal: ({ n }) => `${n} ${n === 1 ? 'dzień' : 'dni'} do celu`,
  ofN: 'z {n}',
  goalReached: 'cel osiągnięty',
  planStarts: 'plan rusza {date}',
  fixedTime: 'stała godzina',
  statStart: 'Start',
  statNow: 'Teraz',
  statGoal: 'Cel',
  statChange: 'Zmiana',
  dashFixed: 'Pobudka codziennie o {t}.',
  dashDone: 'Plan zakończony. Budzik zostaje na {t}.',
  dashEnds: 'Koniec planu: {date}. Potem budzik zostaje na {t}.',
  endPlan: 'Zakończ plan',
  confirmEnd: 'Zakończyć plan? Budzik zostanie rozbrojony.',
  chartDay: 'dzień {n}',
  chartDaily: 'codziennie',

  sound: 'Dźwięk',
  signal: 'Sygnał',
  preview: 'Odsłuchaj',
  ownFile: 'Własny plik',
  choose: 'Wybierz…',
  own: 'Własny: {name}',
  volume: 'Głośność',
  volumeHint: 'To część głośności iPada: ustaw przyciski głośności iPada na stałym poziomie, a tu dobierz głośność alarmu.',
  fade: 'Łagodne narastanie przez 30 s',
  snooze: 'Drzemka',
  maxRing: 'Dzwoń najwyżej',
  sound_chime: 'Dzwonki',
  sound_gentle: 'Łagodna melodia',
  sound_birds: 'Ptaki',
  sound_beep: 'Pikanie',
  sound_bell: 'Dzwonek budzika',

  advanced: 'Zaawansowane',
  playback: 'Odtwarzanie',
  engine_loop: 'Cicha pętla + zegar (sposób 2)',
  engine_webaudio: 'Web Audio (sposób 3)',
  copyLog: 'Kopiuj dziennik',
  clearLog: 'Wyczyść',
  soundTest: 'Test dźwięku',

  goodMorning: 'Dzień dobry',
  ringDay: 'Dzień {i} z {n}',
  snoozeN: 'Drzemka {n} min',
  stop: 'Wyłącz',

  p_cantPlay: 'Nie można odtworzyć dźwięku ({err}).',
  p_error: 'Błąd odtwarzania ({err}).',
  p_missedAsleep: 'Alarm o {t} nie zagrał: iPad uśpił aplikację.',
  p_fileTooBig: 'Plik jest za duży (najwyżej 40 MB). Wybierz krótszy dźwięk.',
  p_fileError: 'Nie udało się wczytać pliku ({err}).',
  p_fileEmpty: 'plik jest pusty albo cichy',
  p_rearmSound: 'Nowy dźwięk ustawiony. Dotknij ekranu, żeby budzik go użył.',
  p_copy: 'Nie udało się skopiować dziennika.',
};

export const DICTS = { en, pl };
export const LOCALES = { en: 'en-GB', pl: 'pl-PL' };

let lang = DEFAULT_LANG;
export const setLang = (l) => { lang = LANGS.includes(l) ? l : DEFAULT_LANG; };
export const getLang = () => lang;
export const locale = () => LOCALES[lang];

export function t(key, params = {}, l = lang) {
  const v = DICTS[l][key] ?? DICTS.en[key];
  if (v === undefined) return key;
  if (typeof v === 'function') return v(params);
  return v.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m));
}

// Tekst HTML (zaufany słownik) z podstawionymi wartościami, które są escapowane.
export function tHTML(key, params = {}, l = lang) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const safe = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, esc(v)]));
  return t(key, safe, l);
}

// Teksty w HTML: <el data-i18n="klucz"> i <el data-i18n-html="klucz">.
export function applyStatic(root = document) {
  root.documentElement && (root.documentElement.lang = lang);
  root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  root.querySelectorAll('[data-i18n-html]').forEach((el) => { el.innerHTML = t(el.dataset.i18nHtml); });
}
