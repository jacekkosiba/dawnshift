import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deviation, tierFor, scorePlan, streakMultiplier, canCheckIn, isValidCheckin, sleptMinutes, sleepTierFor,
  GOAL_BONUS,
} from '../js/score.js';
import { addDays, planDay } from '../js/schedule.js';

const plan = { from: '10:00', to: '7:00', start: '2026-12-13', step: 5 }; // dzień i: 600 − 5i, 36 dni
const today = (n) => addDays(plan.start, n);
// Wpisy: lista przesunięć pobudki (min względem celu) od dnia 0; null = brak wpisu.
// sleep: minuty snu przed celem dnia (liczba dla wszystkich dni, tablica albo null = bez godziny snu).
function make(offsets, { p = plan, sleep = 480 } = {}) {
  const c = {};
  offsets.forEach((o, i) => {
    if (o === null) return;
    const iso = addDays(p.start, i);
    const target = planDay(p, iso).minutes;
    const s = Array.isArray(sleep) ? sleep[i] : sleep;
    c[iso] = { wake: target + o };
    if (s !== null && s !== undefined) c[iso].bed = (((target - s) % 1440) + 1440) % 1440;
  });
  return c;
}
// Same pobudki (sen się nie liczy: dni przed sleepFrom).
const wakeOnly = (c, todayIso, p = plan) => scorePlan(p, c, todayIso, p.start, null);

test('odchylenie: spóźnienie liczy się w pełni, 15 min wcześniej = o czasie', () => {
  assert.equal(deviation(605, 600), 5);
  assert.equal(deviation(590, 600), 0);
  assert.equal(deviation(585, 600), 0);
  assert.equal(deviation(580, 600), 5);
  assert.equal(tierFor(5).id, 'perfect');
  assert.equal(tierFor(6).id, 'close');
  assert.equal(tierFor(30).id, 'fair');
  assert.equal(tierFor(60).id, 'poor');
  assert.equal(tierFor(61).id, 'miss');
});

test('punkty bazowe: pobudka + sen, pudło bez kary', () => {
  const s = scorePlan(plan, make([10, 20, 45, 90]), today(3));
  assert.deepEqual(s.days.map((d) => d.base), [110, 80, 60, 50]);
  assert.equal(s.total, 300);
  const w = wakeOnly(make([10, 20, 45, 90], { sleep: null }), today(3));
  assert.deepEqual(w.days.map((d) => d.base), [60, 30, 10, 0]);
  assert.equal(w.total, 100);
});

test('mnożnik serii: ×3 od 5. idealnego dnia, wstecz', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9].map(streakMultiplier), [1, 1, 1, 1, 3, 3]);
  const three = scorePlan(plan, make([0, 0, 0]), today(2));
  assert.equal(three.total, 450);
  assert.equal(three.nextMultiplierIn, 2);
  assert.equal(wakeOnly(make([0, 0, 0], { sleep: null }), today(2)).total, 300);
  const five = scorePlan(plan, make([0, 0, 0, 0, 0]), today(4));
  assert.equal(five.total, 5 * 150 * 3);
  assert.deepEqual(five.days.map((d) => d.multiplier), [3, 3, 3, 3, 3]);
  assert.equal(five.streak, 5);
  assert.equal(five.nextMultiplierIn, 0);
  // seria przerwana: jej punkty zostają
  const broken = scorePlan(plan, make([0, 0, 0, 10, 0]), today(4));
  assert.equal(broken.total, 450 + 110 + 150);
  assert.deepEqual(broken.days.map((d) => d.multiplier), [1, 1, 1, 1, 1]);
  const kept = scorePlan(plan, make([0, 0, 0, 0, 0, 0, 10]), today(6));
  assert.equal(kept.total, 6 * 150 * 3 + 110);
});

test('sen: liczy się do celu dnia, przez północ', () => {
  assert.equal(sleptMinutes(23 * 60, 7 * 60, 7 * 60), 480);
  assert.equal(sleptMinutes(23 * 60, 8 * 60, 7 * 60), 480); // późna pobudka nie dodaje snu
  assert.equal(sleptMinutes(23 * 60, 6 * 60 + 30, 7 * 60), 450); // wcześniejsza pobudka skraca sen
  assert.equal(sleptMinutes(30, 7 * 60, 7 * 60), 390); // spać po północy
  assert.equal(sleepTierFor(465).id, 'rested');
  assert.equal(sleepTierFor(464).id, 'almost');
  assert.equal(sleepTierFor(420).id, 'almost');
  assert.equal(sleepTierFor(419).id, 'short');
  assert.equal(sleepTierFor(14 * 60 + 1).id, 'invalid'); // pomyłka we wpisie
  assert.equal(sleepTierFor(420, 420).id, 'rested'); // cel 7 h
});

test('sen: idealny dzień wymaga wyspania; brak godziny snu to nie pudło', () => {
  const almost = scorePlan(plan, make([0, 0, 0], { sleep: [480, 450, 480] }), today(2));
  assert.deepEqual(almost.days.map((d) => d.sleepTier.id), ['rested', 'almost', 'rested']);
  assert.deepEqual(almost.days.map((d) => d.ideal), [true, false, true]);
  assert.equal(almost.days[1].base, 125);
  assert.equal(almost.streak, 1);
  const noBed = scorePlan(plan, make([0, 0], { sleep: [480, null] }), today(1));
  assert.equal(noBed.days[1].sleepTier.id, 'none');
  assert.equal(noBed.days[1].base, 100);
  assert.equal(noBed.days[1].ideal, false);
  assert.equal(noBed.missRun, 0);
  const tooLong = scorePlan(plan, make([0], { sleep: 15 * 60 }), today(0));
  assert.equal(tooLong.days[0].sleepTier.id, 'invalid');
  assert.equal(tooLong.days[0].sleep, null);
});

test('sen: cel z planu albo zapisany przy wpisie', () => {
  const p7 = { ...plan, sleep: 420 };
  assert.equal(scorePlan(p7, make([0], { sleep: 420 }), today(0)).days[0].sleepTier.id, 'rested');
  const c = make([0], { sleep: 420 });
  c[plan.start].sleepGoal = 480; // cel zapisany przy wpisie ma pierwszeństwo
  assert.equal(scorePlan(p7, c, today(0)).days[0].sleepTier.id, 'almost');
});

test('sen: dni przed sleepFrom liczą się jak dawniej', () => {
  const c = make([0, 0, 0], { sleep: [null, null, 480] });
  const s = scorePlan(plan, c, today(2), plan.start, today(2));
  assert.deepEqual(s.days.map((d) => d.sleepTier?.id ?? null), [null, null, 'rested']);
  assert.deepEqual(s.days.map((d) => d.ideal), [true, true, true]);
  assert.equal(s.total, 100 + 100 + 150);
});

test('5 pudeł z rzędu zeruje punkty; brak wpisu w przeszłości = pudło', () => {
  const s = wakeOnly(make([0, 0, 0, 90, null, 120, null, 61]), today(7));
  assert.equal(s.days[7].reset, true);
  assert.equal(s.total, 0);
  assert.equal(s.best, 300);
  assert.equal(s.resets, 1);
  const four = wakeOnly(make([0, 90, 90, 90, 90]), today(4));
  assert.equal(four.total, 100);
  assert.equal(four.missRun, 4);
  // po zerowaniu liczy się od nowa
  const after = wakeOnly(make([0, 90, 90, 90, 90, 90, 0]), today(6));
  assert.equal(after.total, 100);
  // zły sen to nigdy pudło
  assert.equal(scorePlan(plan, make([0, 0, 0, 0, 0], { sleep: 120 }), today(4)).missRun, 0);
});

test('dzisiejszy dzień bez wpisu jeszcze nie jest pudłem', () => {
  const s = scorePlan(plan, make([0, 0]), today(2));
  assert.equal(s.days.length, 2);
  assert.equal(s.missRun, 0);
});

test('zapisany cel wpisu ma pierwszeństwo przed zmienionym planem', () => {
  const c = { [plan.start]: { wake: 600, target: 600 } };
  const changed = { ...plan, from: '9:00' };
  assert.equal(scorePlan(changed, c, plan.start).days[0].tier.id, 'perfect');
});

test('premia za cel (plan ≥ 7 dni) i odznaki', () => {
  const week = { from: '7:35', to: '7:00', start: '2026-12-13', step: 5 }; // 7 dni, cel w dniu 7
  const ideal = (n) => make(Array(n).fill(0), { p: week, sleep: null });
  const s = wakeOnly(ideal(9), addDays(week.start, 8), week);
  assert.equal(s.days[7].bonus, GOAL_BONUS);
  assert.equal(s.days[8].bonus, 0);
  assert.equal(s.total, 9 * 100 * 3 + GOAL_BONUS);
  const earned = (r) => r.badges.filter((b) => b.earned).map((b) => b.id);
  assert.deepEqual(earned(s), ['run5', 'week', 'half', 'goal']);
  // utrzymanie celu: 14 idealnych dni od premii
  assert.equal(earned(wakeOnly(ideal(20), addDays(week.start, 19), week)).includes('keep'), false);
  assert.equal(earned(wakeOnly(ideal(21), addDays(week.start, 20), week)).includes('keep'), true);
  // krótki plan: bez premii
  const short = { from: '7:10', to: '7:00', start: '2026-12-13', step: 5 };
  const sh = wakeOnly(make([0, 0, 0, 0], { p: short, sleep: null }), '2026-12-16', short);
  assert.equal(sh.days.reduce((a, d) => a + d.bonus, 0), 0);
  // 7 nocy z rzędu wyspany (pobudka nie musi być idealna)
  const rested = scorePlan(plan, make([10, 10, 10, 10, 10, 10, 10]), today(6));
  assert.deepEqual(earned(rested), ['week', 'rested7']);
  assert.deepEqual(earned(scorePlan(plan, make([10, 10, 10, 10, 10, 10]), today(5))), []);
});

test('wpis tylko na dziś, nie przed startem', () => {
  assert.equal(canCheckIn(plan, today(5), today(5)), true);
  assert.equal(canCheckIn(plan, today(4), today(5)), false);
  assert.equal(canCheckIn(plan, today(3), today(5)), false);
  assert.equal(canCheckIn(plan, today(6), today(5)), false);
  assert.equal(canCheckIn(plan, addDays(plan.start, -1), plan.start), false);
});

test('plan jeszcze nie ruszył: pusty wynik', () => {
  const s = scorePlan(plan, {}, addDays(plan.start, -3));
  assert.equal(s.days.length, 0);
  assert.equal(s.total, 0);
});

test('scoreFrom: start przesunięty wstecz nie tworzy pudeł', () => {
  const earlier = { ...plan, start: addDays(plan.start, -4) };
  const c = { [plan.start]: { wake: 600, target: 600 } };
  const s = scorePlan(earlier, c, plan.start, plan.start, null);
  assert.equal(s.days.length, 1);
  assert.equal(s.total, 100);
  assert.equal(canCheckIn(earlier, addDays(plan.start, -1), addDays(plan.start, -1), plan.start), false);
  // start przesunięty później: wpisy sprzed nowego startu zostają, dni bez wpisu nie są pudłem
  const later = { ...plan, start: addDays(plan.start, 2) };
  const kept = scorePlan(later, make([0, 0, 0], { sleep: null }), addDays(plan.start, 2), plan.start, null);
  assert.equal(kept.days.length, 3);
  assert.equal(kept.total, 300);
  const future = { ...plan, start: addDays(plan.start, 10) };
  const gap = scorePlan(future, make([0], { sleep: null }), addDays(plan.start, 6), plan.start, null);
  assert.equal(gap.days.length, 1);
  assert.equal(gap.missRun, 0);
});

test('walidacja wpisu', () => {
  assert.equal(isValidCheckin({ wake: 420 }), true);
  assert.equal(isValidCheckin({ wake: 420, target: 400 }), true);
  assert.equal(isValidCheckin({ wake: 420, target: 400, bed: 1380, sleepGoal: 480 }), true);
  assert.equal(isValidCheckin({ wake: 'x' }), false);
  assert.equal(isValidCheckin({ wake: 420, target: null }), false);
  assert.equal(isValidCheckin({ wake: 420, bed: 1440 }), false);
  assert.equal(isValidCheckin({ wake: 420, bed: null }), false);
  assert.equal(isValidCheckin({ wake: 420, sleepGoal: 0 }), false);
  assert.equal(isValidCheckin(null), false);
});
