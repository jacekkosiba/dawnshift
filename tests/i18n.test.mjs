import test from 'node:test';
import assert from 'node:assert/strict';
import { DICTS, t, tHTML, setLang, getLang, DEFAULT_LANG } from '../js/i18n.js';

test('domyślnie angielski', () => {
  assert.equal(DEFAULT_LANG, 'en');
  assert.equal(getLang(), 'en');
});

test('oba słowniki mają te same klucze i te same parametry', () => {
  const en = Object.keys(DICTS.en).sort();
  const pl = Object.keys(DICTS.pl).sort();
  assert.deepEqual(pl, en);
  const params = (v) => (typeof v === 'string' ? [...v.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort() : 'fn');
  for (const k of en) assert.deepEqual(params(DICTS.pl[k]), params(DICTS.en[k]), k);
});

test('podstawianie, liczebniki, nieznany klucz, przełączanie języka', () => {
  assert.equal(t('ofN', { n: 36 }), 'of 36');
  assert.equal(t('nDays', { n: 1 }), '1 day');
  assert.equal(t('afterDays', { n: 1 }, 'pl'), 'po 1 dniu');
  assert.equal(t('afterDays', { n: 5 }, 'pl'), 'po 5 dniach');
  assert.equal(t('no_such_key'), 'no_such_key');
  setLang('pl');
  assert.equal(t('alarmOn'), 'Budzik włączony');
  setLang('xx');
  assert.equal(getLang(), 'en');
});

test('tHTML escapuje wartości, ale nie znaczniki słownika', () => {
  const html = tHTML('summaryFixed', { to: '7:00', date: '<script>' });
  assert.match(html, /<b>7:00<\/b>/);
  assert.match(html, /&lt;script&gt;/);
});
