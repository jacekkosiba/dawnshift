// Dane użytkownika: stare i uszkodzone zapisy, archiwum planów, kopia, przeniesienie z podglądu.
import test from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => { mem.set(k, String(v)); },
  removeItem: (k) => { mem.delete(k); },
  key: (i) => [...mem.keys()][i] ?? null,
  get length() { return mem.size; },
};
globalThis.location = { pathname: '/dawnshift/' };
const store = await import('../js/store.js');
const KEY = 'dawnshift:/dawnshift/settings';
const PREVIEW = 'dawnshift:/dawnshift/preview/app/settings';

const plan = { from: '10:00', to: '7:00', start: '2026-12-13', step: 5 };
const old = { plan, planActive: true, snooze: 9, snoozeUntil: 123, checkins: { '2026-12-13': { wake: 600, target: 600 }, x: { wake: 1 }, '2026-12-14': { wake: 'zła' } }, scoreFrom: '2026-12-13', bestEver: 40 };

test('stary zapis: dobre wpisy zostają, nowe pola dostają wartości domyślne', () => {
  const s = store.normalize(old);
  assert.equal(s.planActive, true);
  assert.deepEqual(Object.keys(s.checkins), ['2026-12-13']);
  assert.equal(s.plan.sleep, 480);
  assert.deepEqual(s.archive, []);
  assert.equal(s.bestEver, 40);
  assert.equal('snooze' in s, false);
  assert.equal(s.version, store.STORE_VERSION);
});

test('uszkodzony plan: ekran planu, ale wpisy i archiwum zostają', () => {
  const s = store.normalize({ ...old, plan: { from: 'x' }, archive: [{ plan, checkins: old.checkins, ended: '2026-12-20', total: 100 }] });
  assert.equal(s.planActive, false);
  assert.equal(Object.keys(s.checkins).length, 1);
  assert.equal(s.archive.length, 1);
  assert.equal(s.archive[0].total, 100);
});

test('nieczytelny zapis nie jest tracony', () => {
  mem.clear();
  mem.set(KEY, '{zepsute');
  const s = store.load();
  assert.equal(s.planActive, false);
  assert.equal(store.takeLoadNote(), 'broken');
  const kept = [...mem.keys()].find((k) => k.startsWith(`${KEY}-broken-`));
  assert.equal(mem.get(kept), '{zepsute');
});

test('pusta wersja przejmuje dane z podglądu; własne dane mają pierwszeństwo', () => {
  mem.clear();
  mem.set(PREVIEW, JSON.stringify(old));
  const s = store.load();
  assert.equal(store.takeLoadNote(), `imported:${PREVIEW}`);
  assert.equal(Object.keys(s.checkins).length, 1);
  mem.set(KEY, JSON.stringify({ ...old, checkins: {} }));
  assert.equal(Object.keys(store.load().checkins).length, 0);
  assert.equal(store.takeLoadNote(), null);
});

test('koniec planu: wpisy do archiwum z wynikiem, nic nie znika', () => {
  const s = store.normalize(old);
  const a = store.archiveCurrent(s, '2026-12-14');
  assert.equal(a.total, 100);
  assert.deepEqual(s.checkins, {});
  assert.equal(s.archive.length, 1);
  assert.deepEqual(Object.keys(s.archive[0].checkins), ['2026-12-13']);
  assert.equal(s.bestEver, 100);
  assert.equal(store.archiveCurrent(s, '2026-12-15'), null); // pusty plan: bez wpisu w archiwum
  assert.equal(s.archive.length, 1);
  // archiwum przetrwa zapis i odczyt
  const again = store.normalize(JSON.parse(JSON.stringify(s)));
  assert.equal(again.archive[0].total, 100);
  assert.equal(Object.keys(again.archive[0].checkins).length, 1);
});

test('kopia w pliku: eksport → import daje te same dane', () => {
  const s = store.normalize(old);
  store.archiveCurrent(s, '2026-12-14');
  const back = store.parseExport(store.exportData(s));
  assert.deepEqual(back.archive, s.archive);
  assert.deepEqual(store.parseExport(JSON.stringify(old)).checkins, store.normalize(old).checkins); // surowy zapis też
  assert.throws(() => store.parseExport('{"a":1}'));
  assert.throws(() => store.parseExport('nie json'));
});

test('zły dodatek we wpisie wypada, wpis zostaje', () => {
  const s = store.normalize({ plan, checkins: { '2026-12-13': { wake: 600, target: 600, bed: 'x', sleepGoal: 0 }, '2026-12-14': { wake: 595, bed: 1380 } } });
  assert.deepEqual(s.checkins['2026-12-13'], { wake: 600, target: 600 });
  assert.deepEqual(s.checkins['2026-12-14'], { wake: 595, bed: 1380 });
});

test('przejęcie: najnowsze dane, nie największe', () => {
  mem.clear();
  const big = { plan, checkins: Object.fromEntries([10, 11, 12, 13, 14].map((d) => [`2026-11-${d}`, { wake: 600 }])) };
  mem.set('dawnshift:/dawnshift/preview/stara/settings', JSON.stringify(big));
  mem.set(PREVIEW, JSON.stringify({ plan, checkins: { '2026-12-13': { wake: 600 } } }));
  assert.equal(store.findOtherData().key, PREVIEW);
  assert.equal(store.entryCount(store.load()), 1);
  store.takeLoadNote();
});

test('brak miejsca: save zwraca false zamiast wyjątku, log nie rzuca', () => {
  mem.clear();
  const orig = globalThis.localStorage.setItem;
  globalThis.localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
  try {
    assert.equal(store.save({ a: 1 }), false);
    assert.doesNotThrow(() => store.log('x'));
  } finally { globalThis.localStorage.setItem = orig; }
  assert.equal(store.save({ a: 1 }), true);
});

test('raz dziennie poprzedni stan trafia do kopii', () => {
  mem.clear();
  store.save({ a: 1 });
  assert.equal(mem.get('dawnshift:/dawnshift/backup'), undefined);
  store.save({ a: 2 });
  assert.equal(JSON.parse(mem.get('dawnshift:/dawnshift/backup')).a, 1);
  store.save({ a: 3 }); // ten sam dzień: kopia bez zmian
  assert.equal(JSON.parse(mem.get('dawnshift:/dawnshift/backup')).a, 1);
});
