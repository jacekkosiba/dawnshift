import test from 'node:test';
import assert from 'node:assert/strict';
import { deviation, tierFor, scorePlan, streakMultiplier, canCheckIn, isValidCheckin, GOAL_BONUS } from '../js/score.js';
import { addDays, parseHM } from '../js/schedule.js';

const plan = { from: '10:00', to: '7:00', start: '2026-12-13', step: 5 }; // dzień i: 600 − 5i
const target = (i) => 600 - 5 * i;
// Wpisy: lista przesunięć (min względem celu) od dnia 0; null = brak wpisu.
function make(offsets, p = plan) {
  const c = {};
  offsets.forEach((o, i) => { if (o !== null) c[addDays(p.start, i)] = { wake: (p === plan ? target(i) : parseHM(p.to)) + o }; });
  return c;
}
const today = (n) => addDays(plan.start, n);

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

test('punkty bazowe bez serii', () => {
  const s = scorePlan(plan, make([10, 20, 45, 90]), today(3));
  assert.deepEqual(s.days.map((d) => d.base), [60, 30, 10, 0]);
  assert.equal(s.total, 100 - 20); // pudło: kara −20
  assert.equal(s.days[3].penalty, 20);
  assert.equal(scorePlan(plan, make([90]), today(0)).total, 0); // kara nie schodzi poniżej 0
});

test('mnożnik serii: ×2 od 3. dnia, ×3 od 5. dnia, wstecz', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9].map(streakMultiplier), [1, 1, 2, 2, 3, 3]);
  assert.equal(scorePlan(plan, make([0, 0]), today(1)).total, 200);
  assert.equal(scorePlan(plan, make([0, 0, 0]), today(2)).total, 600);
  const five = scorePlan(plan, make([0, 0, 0, 0, 0]), today(4));
  assert.equal(five.total, 1500);
  assert.deepEqual(five.days.map((d) => d.multiplier), [3, 3, 3, 3, 3]);
  assert.equal(five.streak, 5);
  assert.equal(five.nextMultiplierIn, 0);
  // seria przerwana: jej punkty zostają z mnożnikiem
  const broken = scorePlan(plan, make([0, 0, 0, 10, 0]), today(4));
  assert.equal(broken.total, 600 + 60 + 100); // „Blisko” to nie pudło: bez kary
  assert.deepEqual(broken.days.map((d) => d.multiplier), [2, 2, 2, 1, 1]);
});

test('5 pudeł z rzędu zeruje punkty; brak wpisu w przeszłości = pudło', () => {
  const s = scorePlan(plan, make([0, 0, 0, 90, null, 120, null, 61]), today(7));
  assert.equal(s.days[7].reset, true);
  assert.equal(s.total, 0);
  assert.equal(s.best, 600);
  assert.equal(s.resets, 1);
  const four = scorePlan(plan, make([0, 90, 90, 90, 90]), today(4));
  assert.equal(four.total, 100 - 4 * 20);
  assert.equal(four.missRun, 4);
  // po zerowaniu liczy się od nowa
  const after = scorePlan(plan, make([0, 90, 90, 90, 90, 90, 0]), today(6));
  assert.equal(after.total, 100);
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

test('premia za cel i odznaki', () => {
  const short = { from: '7:10', to: '7:00', start: '2026-12-13', step: 5 }; // dni: 7:10, 7:05, 7:00
  const c = {
    '2026-12-13': { wake: 430 }, '2026-12-14': { wake: 425 }, '2026-12-15': { wake: 420 }, '2026-12-16': { wake: 421 },
  };
  const s = scorePlan(short, c, '2026-12-16');
  assert.equal(s.days[2].bonus, GOAL_BONUS);
  assert.equal(s.days[3].bonus, 0);
  assert.equal(s.total, 4 * 100 * 2 + GOAL_BONUS);
  const earned = s.badges.filter((b) => b.earned).map((b) => b.id);
  assert.deepEqual(earned, ['first', 'run3', 'goal']);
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
  const s = scorePlan(earlier, c, plan.start, plan.start);
  assert.equal(s.days.length, 1);
  assert.equal(s.total, 100);
  assert.equal(canCheckIn(earlier, addDays(plan.start, -1), addDays(plan.start, -1), plan.start), false);
  // start przesunięty później: liczy się od nowego startu
  const later = { ...plan, start: addDays(plan.start, 2) };
  assert.equal(scorePlan(later, make([0, 0, 0]), addDays(plan.start, 2), plan.start).days.length, 1);
});

test('walidacja wpisu', () => {
  assert.equal(isValidCheckin({ wake: 420 }), true);
  assert.equal(isValidCheckin({ wake: 420, target: 400 }), true);
  assert.equal(isValidCheckin({ wake: 'x' }), false);
  assert.equal(isValidCheckin({ wake: 420, target: null }), false);
  assert.equal(isValidCheckin(null), false);
});
