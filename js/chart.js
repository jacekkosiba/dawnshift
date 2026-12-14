// Wykres planu jako SVG (tekst): schodki godzin pobudki dzień po dniu, opcjonalny znacznik dnia.
import { planList, planDays, parseHM, formatHM } from './schedule.js';

const W = 600, H = 150, L = 52, R = 14, T = 16, B = 26;

// labels: { day: (n) => 'dzień n', daily: 'codziennie' } — teksty osi w wybranym języku.
const DEFAULT_LABELS = { day: (n) => `day ${n}`, daily: 'every day' };
export function planChartSVG(plan, markIndex = null, labels = DEFAULT_LABELS) {
  const list = planList(plan);
  const days = Math.max(1, planDays(plan));
  const a = parseHM(plan.from), b = parseHM(plan.to);
  const hi = Math.max(a, b), lo = Math.min(a, b);
  // Każdy dzień to kolumna (days + 1 kolumn), więc poziom celu też ma szerokość.
  const x = (i) => L + ((W - L - R) * i) / (days + 1);
  const y = (m) => (hi === lo ? (T + H - B) / 2 : T + ((hi - m) * (H - T - B)) / (hi - lo));
  const r1 = (v) => Math.round(v * 10) / 10;

  let d = `M${r1(x(0))},${r1(y(list[0].minutes))}`;
  for (let i = 1; i < list.length; i++) d += ` H${r1(x(i))} V${r1(y(list[i].minutes))}`;
  d += ` H${r1(x(days + 1))}`;

  const parts = [
    `<line class="grid" x1="${L}" x2="${W - R}" y1="${r1(y(a))}" y2="${r1(y(a))}"/>`,
    `<line class="grid" x1="${L}" x2="${W - R}" y1="${r1(y(b))}" y2="${r1(y(b))}"/>`,
    `<text x="${L - 8}" y="${r1(y(a)) + 4}" text-anchor="end">${formatHM(a)}</text>`,
    a !== b ? `<text x="${L - 8}" y="${r1(y(b)) + 4}" text-anchor="end">${formatHM(b)}</text>` : '',
    `<text x="${L}" y="${H - 6}">${labels.day(0)}</text>`,
    `<text x="${W - R}" y="${H - 6}" text-anchor="end">${planDays(plan) ? labels.day(planDays(plan)) : labels.daily}</text>`,
    `<path class="line" d="${d}"/>`,
  ];
  if (markIndex !== null && list[markIndex]) {
    const mx = r1(x(markIndex) + (x(1) - x(0)) / 2);
    const my = r1(y(list[markIndex].minutes));
    parts.push(`<line class="nowline" x1="${mx}" x2="${mx}" y1="${T - 6}" y2="${H - B}"/>`, `<circle class="now" cx="${mx}" cy="${my}" r="5"/>`);
  }
  return parts.join('');
}
