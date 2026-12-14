import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseHM, formatHM, addDays, daysBetween, planDays, stepForDays, planDay, planList, planEndDate,
  nextAlarm, crossesMidnight, SUGGESTED_STEP, minStep, maxStep, isValidPlan, MAX_DAYS, bedtimeFor,
} from '../js/schedule.js';

const plan = { from: '10:00', to: '7:00', start: '2026-12-13', step: 5 };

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

test('domyślnie 5 min dziennie: 10:00 → 7:00 w 36 dni', () => {
  assert.equal(SUGGESTED_STEP, 5);
  assert.equal(planDays(plan), 36);
  assert.equal(planDay(plan, '2026-12-10').minutes, 600); // przed startem: godzina „from”
  assert.equal(planDay(plan, '2026-12-13').minutes, 600);
  assert.equal(planDay(plan, '2026-12-14').minutes, 595); // 9:55
  assert.equal(planDay(plan, '2026-12-25').minutes, 540); // dzień 12: 9:00
  assert.equal(planEndDate(plan), '2027-01-18');
  assert.equal(planDay(plan, '2027-01-18').minutes, 420);
  assert.equal(planDay(plan, '2027-01-18').done, true);
  assert.equal(planDay(plan, '2027-03-01').minutes, 420); // po celu zostaje 7:00
});

test('ostatni krok krótszy, żeby trafić w cel', () => {
  const p = { from: '9:30', to: '7:00', start: '2026-12-13', step: 7 }; // 150 min
  assert.equal(planDays(p), 22);
  const l = planList(p);
  assert.equal(l.at(-2).minutes, 570 - 7 * 21); // 7:03
  assert.equal(l.at(-1).minutes, 420);
});

test('zmiana dni ↔ zmiana dzienna', () => {
  assert.equal(stepForDays(plan, 30), 6);
  assert.equal(stepForDays(plan, 40), 4.5);
  const p40 = { ...plan, step: stepForDays(plan, 40) };
  assert.equal(planDays(p40), 40);
  assert.equal(planDay(p40, '2026-12-14').minutes, 596); // 595,5 → zaokrąglone
  for (const days of [1, 7, 13, 29, 36, 90, 180]) assert.equal(planDays({ ...plan, step: stepForDays(plan, days) }), days);
});

test('plan: monotoniczny, od „from” do „to”, pełne minuty', () => {
  const l = planList({ from: '9:47', to: '6:15', start: '2026-12-13', step: 4.3 });
  assert.equal(l[0].minutes, parseHM('9:47'));
  assert.equal(l.at(-1).minutes, parseHM('6:15'));
  for (let i = 1; i < l.length; i++) {
    assert.ok(l[i].minutes <= l[i - 1].minutes);
    assert.ok(Number.isInteger(l[i].minutes));
  }
});

test('plan w drugą stronę (później) i stała godzina', () => {
  const later = { from: '6:00', to: '8:00', start: '2026-12-13', step: 30 };
  assert.deepEqual(planList(later).map((p) => formatHM(p.minutes)), ['6:00', '6:30', '7:00', '7:30', '8:00']);
  const fixed = { from: '7:00', to: '7:00', start: '2026-12-13', step: 5 };
  assert.equal(planDays(fixed), 0);
  assert.equal(planDay(fixed, '2027-01-01').minutes, 420);
  assert.equal(planDay(fixed, '2026-12-13').done, true);
});

test('przez północ wykrywane', () => {
  assert.equal(crossesMidnight({ from: '0:30', to: '23:30' }), true);
  assert.equal(crossesMidnight(plan), false);
});

test('nextAlarm: dziś albo jutro, godzina z dnia alarmu', () => {
  const evening = new Date(2026, 11, 13, 22, 30); // wieczór dnia 0 → rano dnia 1
  const r = nextAlarm(plan, evening);
  assert.equal(r.iso, '2026-12-14');
  assert.equal(formatHM(r.minutes), '9:55');
  assert.equal(r.at.getTime(), new Date(2026, 11, 14, 9, 55).getTime());
  const fixed = { from: '7:00', to: '7:00', start: '2026-12-13', step: 5 };
  assert.equal(nextAlarm(fixed, new Date(2026, 11, 13, 5, 0)).at.getTime(), new Date(2026, 11, 13, 7, 0).getTime());
  assert.equal(nextAlarm(fixed, new Date(2026, 11, 13, 7, 0)).at.getTime(), new Date(2026, 11, 14, 7, 0).getTime());
});

test('długi plan z małym krokiem kończy się dokładnie na celu (limit dni)', () => {
  const p = { from: '12:00', to: '5:00', start: '2026-12-13', step: 1 }; // 420 min > 365 dni
  assert.equal(minStep(p), 2);
  assert.equal(planDays(p), MAX_DAYS);
  assert.equal(planList(p).at(-1).minutes, 300);
  assert.equal(planDay(p, '2030-01-01').minutes, 300);
});

test('krok większy niż różnica: jeden dzień, granice kroku', () => {
  const p = { from: '7:00', to: '6:55', start: '2026-12-13', step: 60 };
  assert.equal(maxStep(p), 5);
  assert.equal(planDays(p), 1);
  assert.equal(planDay(p, '2026-12-14').minutes, 415);
});

test('walidacja zapisanego planu', () => {
  assert.equal(isValidPlan(plan), true);
  assert.equal(isValidPlan({ ...plan, step: NaN }), false);
  assert.equal(isValidPlan({ ...plan, from: 'x' }), false);
  assert.equal(isValidPlan({ ...plan, start: undefined }), false);
  assert.equal(isValidPlan({ ...plan, sleep: 480 }), true);
  assert.equal(isValidPlan({ ...plan, sleep: 'x' }), false);
});

test('pora spać: cel snu przed pobudką, przez północ', () => {
  assert.equal(formatHM(bedtimeFor(plan, plan.start)), '2:00'); // 10:00 − 8 h
  assert.equal(formatHM(bedtimeFor({ ...plan, sleep: 450 }, addDays(plan.start, 36))), '23:30'); // 7:00 − 7,5 h
});

test('nextAlarm: przed startem planu pierwszy alarm w dniu startu', () => {
  const plan = { from: '10:00', to: '7:00', start: '2026-12-20', step: 5 };
  assert.equal(nextAlarm(plan, new Date(2026, 11, 13, 5, 0)).at.getTime(), new Date(2026, 11, 20, 10, 0).getTime());
  assert.equal(nextAlarm(plan, new Date(2026, 11, 19, 9, 0)).at.getTime(), new Date(2026, 11, 20, 10, 0).getTime());
  assert.equal(nextAlarm(plan, new Date(2026, 11, 20, 10, 0)).at.getTime(), new Date(2026, 11, 21, 9, 55).getTime());
});
