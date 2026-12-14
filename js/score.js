// Punkty za pobudki i sen. Czyste funkcje (bez DOM), testowane w tests/score.test.mjs.
//
// Zasady (prosto: punkty pomagają, ale najważniejszy jest sen):
// - Pobudka: wpis realnej godziny (tylko dziś). Odchylenie = spóźnienie względem celu dnia;
//   pobudka do EARLY_GRACE min przed celem liczy się jak o czasie (dalej: nadwyżka ponad tę granicę).
//   Ocena: ≤5 min Idealnie 100, ≤15 Blisko 60, ≤30 Nieźle 30, ≤60 Słabo 10, >60 albo brak wpisu Pudło 0.
// - Sen: godzina pójścia spać (przycisk „Idę spać” albo pole przy wpisie). Liczy się sen do celu dnia
//   (późniejsza pobudka nie dodaje snu). ≥ cel − 15 min Wyspany 50, ≥ cel − 60 min Prawie 25, mniej Za krótko 0.
//   Brak godziny snu: 0 pkt, ale to nie pudło.
// - Idealny dzień = pobudka Idealnie i (gdy sen się liczy) Wyspany. Od 5. idealnego dnia z rzędu
//   cała seria liczy się ×3 (także wstecz). Każdy inny dzień kończy serię; jej punkty zostają.
// - Pudło (pobudka >60 min albo brak wpisu za miniony dzień) nie odbiera punktów,
//   ale 5 pudeł z rzędu zeruje wynik (rekord i odznaki zostają).
// - Pierwszy idealny dzień na godzinie docelowej w planie ≥ GOAL_MIN_DAYS dni: jednorazowo +1000 (bez mnożnika).
// - Punkty liczą się od `scoreFrom` (dzień włączenia planu). Zmiana planu nie gubi dni: wpisy sprzed nowego
//   startu zostają, a dni sprzed startu bez wpisu są pomijane (nie są pudłem). Sen liczy się od `sleepFrom`
//   (dzień, od którego aplikacja zna sen; wcześniejsze dni liczą się jak dawniej).
// Nazwy ocen i odznak tłumaczy UI (i18n: tier_<id>, sleep_<id>, badge_<id>).

import { addDays, daysBetween, planDay } from './schedule.js';

export const EARLY_GRACE = 15;
export const RESET_AFTER_MISSES = 5;
export const GOAL_BONUS = 1000;
export const GOAL_MIN_DAYS = 7;
export const EDITABLE_DAYS_BACK = 0;
export const STREAK_LEN = 5;
export const STREAK_MULT = 3;
export const KEEP_DAYS = 14;

export const TIERS = [
  { id: 'perfect', max: 5, points: 100 },
  { id: 'close', max: 15, points: 60 },
  { id: 'fair', max: 30, points: 30 },
  { id: 'poor', max: 60, points: 10 },
  { id: 'miss', max: Infinity, points: 0 },
];
export const NO_ENTRY = { id: 'none', points: 0 };

// Sen: `minus` = ile minut poniżej celu snu jeszcze mieści się w ocenie.
export const SLEEP_TIERS = [
  { id: 'rested', minus: 15, points: 50 },
  { id: 'almost', minus: 60, points: 25 },
  { id: 'short', minus: Infinity, points: 0 },
];
export const SLEEP_NONE = { id: 'none', points: 0 }; // brak godziny snu
export const SLEEP_INVALID = { id: 'invalid', points: 0 }; // > SLEEP_MAX: pomyłka we wpisie
export const SLEEP_MAX = 14 * 60; // dłużej = pomyłka we wpisie, nie sen
export const DEFAULT_SLEEP_GOAL = 480;
export const SLEEP_GOAL_MIN = 300;
export const SLEEP_GOAL_MAX = 660;
export const SLEEP_GOAL_STEP = 15;

export const streakMultiplier = (len) => (len >= STREAK_LEN ? STREAK_MULT : 1);

// Odchylenie w minutach (≥ 0) dla pobudki `wake` przy celu `target`.
export function deviation(wake, target) {
  const diff = wake - target;
  return diff >= 0 ? diff : Math.max(0, -diff - EARLY_GRACE);
}

export const tierFor = (dev) => TIERS.find((t) => dev <= t.max);

// Policzony sen w minutach: od pójścia spać do pobudki, najdalej do celu dnia (przez północ).
export const sleptMinutes = (bed, wake, target) => (((Math.min(wake, target) - bed) % 1440) + 1440) % 1440;

export function sleepTierFor(slept, goal = DEFAULT_SLEEP_GOAL) {
  if (slept > SLEEP_MAX) return SLEEP_INVALID;
  return SLEEP_TIERS.find((t) => slept >= goal - t.minus);
}

export const sleepGoalOf = (plan) => (Number.isFinite(plan?.sleep) ? plan.sleep : DEFAULT_SLEEP_GOAL);

// Wynik planu do dnia `todayIso` włącznie (dzisiaj tylko, jeśli jest wpis).
// checkins: { 'RRRR-MM-DD': { wake, target?, bed?, sleepGoal? } } (minuty); zapisane target/sleepGoal mają pierwszeństwo.
// sleepFrom: dzień, od którego liczy się sen; null = sen się nie liczy (pominięty argument = od scoreFrom).
export function scorePlan(plan, checkins, todayIso, scoreFrom = plan.start, sleepFrom = scoreFrom) {
  const from = scoreFrom || plan.start;
  const days = [];
  let committed = 0; // punkty spoza bieżącej serii idealnych dni
  let runSum = 0; // suma punktów bazowych bieżącej serii
  let runLen = 0;
  let missRun = 0;
  let best = 0;
  let idealTotal = 0;
  let noMissRun = 0;
  let bestNoMissRun = 0;
  let bestRun = 0;
  let restedRun = 0;
  let bestRestedRun = 0;
  let half = false;
  let goalBonus = false;
  let keepDays = 0;
  let resets = 0;
  const total = () => committed + runSum * streakMultiplier(runLen);

  const last = checkins[todayIso] ? todayIso : addDays(todayIso, -1);
  const n = daysBetween(from, last);
  for (let i = 0; i <= n; i++) {
    const iso = addDays(from, i);
    const entry = checkins[iso];
    if (iso < plan.start && !entry) continue; // przed (przesuniętym) startem: nie było budzika
    const pd = planDay(plan, iso);
    const target = entry?.target ?? pd.minutes;
    const day = { iso, index: pd.index, target, wake: entry?.wake ?? null, bed: entry?.bed ?? null, bonus: 0, reset: false };
    if (entry) {
      day.deviation = deviation(entry.wake, target);
      day.tier = tierFor(day.deviation);
    } else {
      day.deviation = null;
      day.tier = NO_ENTRY;
    }

    day.sleep = null;
    day.sleepTier = null; // null = sen jeszcze się nie liczył (dzień przed sleepFrom)
    if (sleepFrom && iso >= sleepFrom) {
      if (entry && Number.isFinite(entry.bed)) {
        day.sleep = sleptMinutes(entry.bed, entry.wake, target);
        day.sleepTier = sleepTierFor(day.sleep, entry.sleepGoal ?? sleepGoalOf(plan));
        if (day.sleepTier === SLEEP_INVALID) day.sleep = null;
      } else {
        day.sleepTier = SLEEP_NONE;
      }
    }
    day.base = day.tier.points + (day.sleepTier?.points ?? 0);
    day.ideal = day.tier.id === 'perfect' && (day.sleepTier === null || day.sleepTier.id === 'rested');

    if (day.ideal) {
      runSum += day.base;
      runLen += 1;
      idealTotal += 1;
      bestRun = Math.max(bestRun, runLen);
      if (pd.done && goalBonus) keepDays += 1;
      if (!goalBonus && pd.done && pd.days >= GOAL_MIN_DAYS) {
        goalBonus = true;
        keepDays = 1;
        day.bonus = GOAL_BONUS;
        committed += GOAL_BONUS;
      }
    } else {
      committed += runSum * streakMultiplier(runLen) + day.base;
      runSum = 0;
      runLen = 0;
    }
    day.multiplier = 1;
    days.push(day);
    // Mnożnik serii działa wstecz: wszystkie dni serii dostają jej bieżący mnożnik.
    for (let k = days.length - runLen; k < days.length; k++) days[k].multiplier = streakMultiplier(runLen);

    restedRun = day.sleepTier?.id === 'rested' ? restedRun + 1 : 0;
    bestRestedRun = Math.max(bestRestedRun, restedRun);

    const missed = day.tier.id === 'miss' || day.tier.id === 'none';
    if (!missed && pd.days >= GOAL_MIN_DAYS && pd.index >= Math.ceil(pd.days / 2)) half = true;
    missRun = missed ? missRun + 1 : 0;
    noMissRun = missed ? 0 : noMissRun + 1;
    bestNoMissRun = Math.max(bestNoMissRun, noMissRun);
    if (missRun >= RESET_AFTER_MISSES) {
      committed = 0;
      runSum = 0;
      runLen = 0;
      missRun = 0;
      resets += 1;
      day.reset = true;
    }
    day.total = total();
    best = Math.max(best, day.total);
  }

  // Kolejność = kolejność na ekranie; trofea (goal, keep) na końcu.
  const badges = [
    { id: 'run5', earned: bestRun >= STREAK_LEN },
    { id: 'week', earned: bestNoMissRun >= 7 },
    { id: 'rested7', earned: bestRestedRun >= 7 },
    { id: 'half', earned: half },
    { id: 'goal', earned: goalBonus },
    { id: 'keep', earned: keepDays >= KEEP_DAYS },
  ];

  return {
    total: total(), best, days, streak: runLen, multiplier: streakMultiplier(runLen),
    nextMultiplierIn: Math.max(0, STREAK_LEN - runLen),
    missRun, resets, idealTotal, badges,
  };
}

// Czy wpis dla dnia `iso` można dodać/zmienić dzisiaj (`todayIso`).
export function canCheckIn(plan, iso, todayIso, scoreFrom = plan.start) {
  const back = daysBetween(iso, todayIso);
  const from = scoreFrom > plan.start ? scoreFrom : plan.start;
  return back >= 0 && back <= EDITABLE_DAYS_BACK && daysBetween(from, iso) >= 0;
}

const optMinutes = (v, max) => v === undefined || (Number.isFinite(v) && v >= 0 && v <= max);

// Wpis z poprawnymi liczbami (stary albo ręcznie zmieniony zapis nie może zepsuć wyniku).
export const isValidCheckin = (c) => !!c && Number.isFinite(c.wake)
  && (c.target === undefined || Number.isFinite(c.target))
  && optMinutes(c.bed, 1439) && (c.sleepGoal === undefined || (optMinutes(c.sleepGoal, SLEEP_GOAL_MAX) && c.sleepGoal >= SLEEP_GOAL_MIN));
