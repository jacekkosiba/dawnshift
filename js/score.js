// Punkty za pobudki. Czyste funkcje (bez DOM), testowane w tests/score.test.mjs.
//
// Zasady:
// - Każdy dzień planu: wpis realnej godziny pobudki (tylko dziś: prosta obsługa). Odchylenie = spóźnienie względem celu dnia;
//   pobudka do EARLY_GRACE min przed celem liczy się jak o czasie (dalej: nadwyżka ponad tę granicę).
// - Ocena: ≤5 min Idealnie 100, ≤15 Blisko 60, ≤30 Nieźle 30, ≤60 Słabo 10, >60 albo brak wpisu Pudło 0.
// - Seria idealnych dni: od 3. dnia cała seria ×2, od 5. dnia cała seria ×3 (także wstecz).
// - Pudło (albo brak wpisu): kara −20 (wynik nie spada poniżej 0). 5 pudeł z rzędu zeruje punkty.
// - Pierwszy idealny dzień na godzinie docelowej (koniec planu): jednorazowo +300.
// - Dni bez wpisu liczą się jako pudło dopiero, gdy minęły (dzisiejszy dzień czeka na wpis).
// - Punkty liczą się od `scoreFrom` (dzień włączenia planu): przesunięcie startu planu wstecz
//   nie tworzy pudeł, których nie dało się uniknąć.
// Nazwy ocen i odznak tłumaczy UI (i18n: tier_<id>, badge_<id>).

import { addDays, daysBetween, planDay } from './schedule.js';

export const EARLY_GRACE = 15;
export const RESET_AFTER_MISSES = 5;
export const GOAL_BONUS = 300;
export const EDITABLE_DAYS_BACK = 0;
export const MISS_PENALTY = 20;

export const TIERS = [
  { id: 'perfect', name: 'Idealnie', max: 5, points: 100 },
  { id: 'close', name: 'Blisko', max: 15, points: 60 },
  { id: 'fair', name: 'Nieźle', max: 30, points: 30 },
  { id: 'poor', name: 'Słabo', max: 60, points: 10 },
  { id: 'miss', name: 'Pudło', max: Infinity, points: 0 },
];
export const NO_ENTRY = { id: 'none', name: 'Brak wpisu', points: 0 };

export const streakMultiplier = (len) => (len >= 5 ? 3 : len >= 3 ? 2 : 1);

// Odchylenie w minutach (≥ 0) dla pobudki `wake` przy celu `target`.
export function deviation(wake, target) {
  const diff = wake - target;
  return diff >= 0 ? diff : Math.max(0, -diff - EARLY_GRACE);
}

export const tierFor = (dev) => TIERS.find((t) => dev <= t.max);

// Wynik planu do dnia `todayIso` włącznie (dzisiaj tylko, jeśli jest wpis).
// checkins: { 'RRRR-MM-DD': { wake: minuty, target?: minuty } }; target zapisany przy wpisie ma pierwszeństwo.
export function scorePlan(plan, checkins, todayIso, scoreFrom = plan.start) {
  const from = scoreFrom > plan.start ? scoreFrom : plan.start;
  const days = [];
  let committed = 0; // punkty spoza bieżącej serii idealnych
  let runSum = 0; // suma punktów bazowych bieżącej serii
  let runLen = 0;
  let missRun = 0;
  let best = 0;
  let perfectTotal = 0;
  let noMissRun = 0;
  let bestNoMissRun = 0;
  let bestRun = 0;
  let goalBonus = false;
  let resets = 0;
  const total = () => committed + runSum * streakMultiplier(runLen);

  const last = checkins[todayIso] ? todayIso : addDays(todayIso, -1);
  const n = daysBetween(from, last);
  for (let i = 0; i <= n; i++) {
    const iso = addDays(from, i);
    const pd = planDay(plan, iso);
    const entry = checkins[iso];
    const target = entry?.target ?? pd.minutes;
    const day = { iso, index: pd.index, target, wake: entry?.wake ?? null, bonus: 0, penalty: 0, reset: false };
    if (entry) {
      day.deviation = deviation(entry.wake, target);
      day.tier = tierFor(day.deviation);
    } else {
      day.deviation = null;
      day.tier = NO_ENTRY;
    }
    day.base = day.tier.points;

    if (day.tier.id === 'perfect') {
      runSum += day.base;
      runLen += 1;
      perfectTotal += 1;
      bestRun = Math.max(bestRun, runLen);
      if (!goalBonus && pd.done && pd.days > 0) { goalBonus = true; day.bonus = GOAL_BONUS; committed += GOAL_BONUS; }
    } else {
      committed += runSum * streakMultiplier(runLen) + day.base;
      runSum = 0;
      runLen = 0;
    }
    day.multiplier = 1;
    days.push(day);
    // Mnożnik serii działa wstecz: wszystkie dni serii dostają jej bieżący mnożnik.
    for (let k = days.length - runLen; k < days.length; k++) days[k].multiplier = streakMultiplier(runLen);

    const missed = day.tier.id === 'miss' || day.tier.id === 'none';
    if (missed) {
      day.penalty = Math.min(MISS_PENALTY, committed);
      committed -= day.penalty;
    }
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

  const badges = [
    { id: 'first', name: 'Pierwszy wpis', earned: days.some((d) => d.wake !== null) },
    { id: 'run3', name: 'Seria 3 × idealnie', earned: bestRun >= 3 },
    { id: 'run5', name: 'Seria 5 × idealnie', earned: bestRun >= 5 },
    { id: 'week', name: 'Tydzień bez pudła', earned: bestNoMissRun >= 7 },
    { id: 'ten', name: '10 idealnych dni', earned: perfectTotal >= 10 },
    { id: 'goal', name: 'Cel osiągnięty', earned: goalBonus },
  ];

  return {
    total: total(), best, days, streak: runLen, multiplier: streakMultiplier(runLen),
    nextMultiplierIn: runLen >= 5 ? 0 : runLen >= 3 ? 5 - runLen : 3 - runLen,
    missRun, resets, perfectTotal, badges,
  };
}

// Czy wpis dla dnia `iso` można dodać/zmienić dzisiaj (`todayIso`).
export function canCheckIn(plan, iso, todayIso, scoreFrom = plan.start) {
  const back = daysBetween(iso, todayIso);
  const from = scoreFrom > plan.start ? scoreFrom : plan.start;
  return back >= 0 && back <= EDITABLE_DAYS_BACK && daysBetween(from, iso) >= 0;
}

// Wpis z poprawnymi liczbami (stary albo ręcznie zmieniony zapis nie może zepsuć wyniku).
export const isValidCheckin = (c) => !!c && Number.isFinite(c.wake) && (c.target === undefined || Number.isFinite(c.target));
