import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseHM, formatHM, addDays, daysBetween, goalDay, goalStep, goalPlan, goalEndDate, nextAlarm,
} from '../js/schedule.js';

const goal = { from: '10:00', to: '7:00', start: '2026-12-13', days: 30 };

test('parseHM / formatHM', () => {
  assert.equal(parseHM('7:05'), 425);
  assert.equal(parseHM('10:00'), 600);
  assert.equal(formatHM(425), '7:05');
  assert.equal(formatHM(1440 + 5), '0:05');
  assert.throws(() => parseHM('7.05'));
});

test('daty: przejście miesiąca, roku i zmiana czasu', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2027-03-27', 2), '2027-03-29'); // zmiana czasu w Europie 28.03
  assert.equal(daysBetween('2027-03-27', '2027-03-29'), 2);
  assert.equal(daysBetween('2026-12-13', '2026-12-12'), -1);
});

test('cel stopniowy 10:00 → 7:00 w 30 dni', () => {
  assert.equal(goalStep(goal), -6);
  assert.equal(goalDay(goal, '2026-12-10').minutes, 600); // przed startem: godzina „od”
  assert.equal(goalDay(goal, '2026-12-13').minutes, 600);
  assert.equal(goalDay(goal, '2026-12-14').minutes, 594); // 9:54
  assert.equal(goalDay(goal, '2026-12-28').minutes, 510); // dzień 15: 8:30
  assert.equal(goalDay(goal, '2027-01-12').minutes, 420); // dzień 30: cel
  assert.equal(goalDay(goal, '2027-02-01').minutes, 420); // po celu zostaje 7:00
  assert.equal(goalDay(goal, '2027-01-12').done, true);
  assert.equal(goalEndDate(goal), '2027-01-12');
});

test('plan: monotoniczny, od „od” do „do”, zaokrąglenie do minuty', () => {
  const g = { from: '9:30', to: '6:45', start: '2026-12-13', days: 21 };
  const plan = goalPlan(g);
  assert.equal(plan.length, 22);
  assert.equal(plan[0].minutes, parseHM('9:30'));
  assert.equal(plan.at(-1).minutes, parseHM('6:45'));
  for (let i = 1; i < plan.length; i++) {
    assert.ok(plan[i].minutes <= plan[i - 1].minutes);
    assert.ok(Number.isInteger(plan[i].minutes));
  }
});

test('cel w drugą stronę (później) też działa', () => {
  const g = { from: '6:00', to: '8:00', start: '2026-12-13', days: 4 };
  assert.deepEqual(goalPlan(g).map((p) => formatHM(p.minutes)), ['6:00', '6:30', '7:00', '7:30', '8:00']);
});

test('nextAlarm: stała godzina, dziś albo jutro', () => {
  const s = { mode: 'fixed', time: '7:00' };
  const evening = new Date(2026, 11, 12, 22, 30);
  assert.equal(nextAlarm(s, evening).at.getTime(), new Date(2026, 11, 13, 7, 0).getTime());
  const early = new Date(2026, 11, 13, 5, 0);
  assert.equal(nextAlarm(s, early).at.getTime(), new Date(2026, 11, 13, 7, 0).getTime());
  const exactly = new Date(2026, 11, 13, 7, 0);
  assert.equal(nextAlarm(s, exactly).at.getTime(), new Date(2026, 11, 14, 7, 0).getTime());
});

test('nextAlarm: cel bierze godzinę z dnia alarmu', () => {
  const s = { mode: 'goal', goal };
  const r = nextAlarm(s, new Date(2026, 11, 13, 23, 0)); // wieczór dnia 0 → rano dnia 1
  assert.equal(r.iso, '2026-12-14');
  assert.equal(formatHM(r.minutes), '9:54');
  assert.equal(r.at.getHours(), 9);
  assert.equal(r.at.getMinutes(), 54);
});
