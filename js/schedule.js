// Harmonogram pobudek: stała godzina albo cel stopniowy (liniowe przesuwanie z dnia na dzień).
// Daty jako 'RRRR-MM-DD' w czasie lokalnym, godziny jako minuty od północy.

const pad = (n) => String(n).padStart(2, '0');

export function parseHM(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s).trim());
  if (!m) throw new Error(`zła godzina: ${s}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

export function formatHM(min) {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${Math.floor(m / 60)}:${pad(m % 60)}`;
}

export const toISODate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function fromISODate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(iso, n) {
  const d = fromISODate(iso);
  d.setDate(d.getDate() + n);
  return toISODate(d);
}

// Liczba dni kalendarzowych od a do b (odporna na zmianę czasu letni/zimowy).
export const daysBetween = (a, b) => Math.round((fromISODate(b) - fromISODate(a)) / 86400000);

// Dzień celu dla daty: index 0 = dzień startu (godzina „od”), index = days → godzina „do”.
export function goalDay(goal, iso) {
  const from = parseHM(goal.from);
  const to = parseHM(goal.to);
  const days = Math.max(1, Math.round(goal.days));
  const index = Math.min(days, Math.max(0, daysBetween(goal.start, iso)));
  return { index, days, minutes: Math.round(from + ((to - from) * index) / days), done: index >= days };
}

// Średnia zmiana na dzień w minutach (ujemna = coraz wcześniej).
export const goalStep = (goal) => (parseHM(goal.to) - parseHM(goal.from)) / Math.max(1, Math.round(goal.days));

export const goalEndDate = (goal) => addDays(goal.start, Math.max(1, Math.round(goal.days)));

export function goalPlan(goal) {
  const days = Math.max(1, Math.round(goal.days));
  const plan = [];
  for (let i = 0; i <= days; i++) {
    const iso = addDays(goal.start, i);
    plan.push({ iso, ...goalDay(goal, iso) });
  }
  return plan;
}

export function alarmMinutes(settings, iso) {
  return settings.mode === 'goal' ? goalDay(settings.goal, iso).minutes : parseHM(settings.time);
}

// Najbliższy alarm po chwili `now`: dziś, jeśli godzina jeszcze nie minęła, inaczej jutro.
export function nextAlarm(settings, now = new Date()) {
  const today = toISODate(now);
  for (let i = 0; i < 3; i++) {
    const iso = addDays(today, i);
    const minutes = alarmMinutes(settings, iso);
    const at = fromISODate(iso);
    at.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
    if (at > now) return { at, iso, minutes };
  }
  throw new Error('brak alarmu w ciągu 3 dni');
}
