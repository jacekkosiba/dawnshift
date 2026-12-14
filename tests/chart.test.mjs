import test from 'node:test';
import assert from 'node:assert/strict';
import { planChartSVG } from '../js/chart.js';

test('wykres: schodki, etykiety, znacznik dnia', () => {
  const plan = { from: '10:00', to: '7:00', start: '2026-12-13', step: 5 };
  const svg = planChartSVG(plan, 5);
  assert.equal((svg.match(/ H/g) || []).length, 37); // 36 kroków + poziom celu
  assert.match(svg, />10:00</);
  assert.match(svg, />7:00</);
  assert.match(svg, />day 36</);
  assert.match(planChartSVG(plan, null, { day: (n) => `dzień ${n}`, daily: 'codziennie' }), />dzień 36</);
  assert.match(svg, /<circle class="now"/);
  assert.doesNotMatch(svg, /NaN/);
  assert.doesNotMatch(planChartSVG(plan), /<circle/);
});

test('wykres: stała godzina bez NaN', () => {
  const svg = planChartSVG({ from: '7:00', to: '7:00', start: '2026-12-13', step: 5 }, null);
  assert.doesNotMatch(svg, /NaN/);
  assert.match(svg, /<path class="line"/);
});
