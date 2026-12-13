// Plan pobudek: od godziny „from” do „to”, co dzień o `step` minut bliżej celu, start w dniu `start`.
// Ostatni krok może być krótszy, żeby trafić dokładnie w cel. Po dojściu budzik zostaje na godzinie celu.
// Daty jako 'RRRR-MM-DD' w czasie lokalnym, godziny jako minuty od północy.

const pad = (n) => String(n).padStart(2, '0');

export const SUGGESTED_STEP = 5;
export const MAX_DAYS = 365;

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

// Różnica cel − start w minutach (ujemna = coraz wcześniej).
export const planDelta = (plan) => parseHM(plan.to) - parseHM(plan.from);

// Plan przez północ (np. 0:30 → 23:30) nie ma sensu dla porannej pobudki.
export const crossesMidnight = (plan) => Math.abs(planDelta(plan)) > 720;

// Najmniejsza i największa sensowna dzienna zmiana dla planu (plan trwa najwyżej MAX_DAYS dni).
export const minStep = (plan) => Math.max(1, Math.ceil(Math.abs(planDelta(plan)) / MAX_DAYS));
export const maxStep = (plan) => Math.max(1, Math.abs(planDelta(plan)));

// Dzienna zmiana faktycznie użyta w planie (w granicach minStep..maxStep, ułamki dozwolone).
export const effectiveStep = (plan) => Math.min(maxStep(plan), Math.max(Math.abs(planDelta(plan)) / MAX_DAYS, Number(plan.step) || SUGGESTED_STEP));

// Liczba dni dojścia przy danej dziennej zmianie (0 = stała godzina).
export function planDays(plan) {
  const diff = Math.abs(planDelta(plan));
  if (diff === 0) return 0;
  return Math.min(MAX_DAYS, Math.ceil(diff / effectiveStep(plan) - 1e-9));
}

// Dzienna zmiana potrzebna, żeby dojść do celu w `days` dni.
export function stepForDays(plan, days) {
  const diff = Math.abs(planDelta(plan));
  return diff === 0 ? plan.step : diff / Math.max(1, Math.round(days));
}

// Dzień planu: index 0 = start (godzina „from”), index = days → cel.
export function planDay(plan, iso) {
  const delta = planDelta(plan);
  const days = planDays(plan);
  const index = Math.min(days, Math.max(0, daysBetween(plan.start, iso)));
  const moved = index >= days ? Math.abs(delta) : Math.min(Math.abs(delta), effectiveStep(plan) * index);
  return { index, days, minutes: Math.round(parseHM(plan.from) + Math.sign(delta) * moved), done: index >= days };
}

export const planEndDate = (plan) => addDays(plan.start, planDays(plan));

export function planList(plan) {
  const out = [];
  for (let i = 0; i <= planDays(plan); i++) {
    const iso = addDays(plan.start, i);
    out.push({ iso, ...planDay(plan, iso) });
  }
  return out;
}

// Czy zapisany plan ma poprawne pola (np. po ręcznej zmianie danych albo starej wersji aplikacji).
export function isValidPlan(plan) {
  try {
    parseHM(plan.from);
    parseHM(plan.to);
    return /^\d{4}-\d{2}-\d{2}$/.test(plan.start) && Number.isFinite(Number(plan.step)) && Number(plan.step) > 0
      && (plan.sleep === undefined || (Number.isFinite(plan.sleep) && plan.sleep >= 60 && plan.sleep <= 1440));
  } catch {
    return false;
  }
}

// Pora pójścia spać przed pobudką w dniu `iso`: cel snu przed godziną pobudki (minuty, może być ujemna:
// formatHM zawija przez północ). Brak plan.sleep = 8 h.
export const bedtimeFor = (plan, iso) => planDay(plan, iso).minutes - (Number.isFinite(plan.sleep) ? plan.sleep : 480);

// Najbliższy alarm po chwili `now`: dziś, jeśli godzina jeszcze nie minęła, inaczej jutro.
// Przed startem planu nie dzwoni: pierwszy alarm jest w dniu startu.
export function nextAlarm(plan, now = new Date()) {
  const today = toISODate(now);
  const first = plan.start > today ? plan.start : today;
  for (let i = 0; i < 3; i++) {
    const iso = addDays(first, i);
    const { minutes } = planDay(plan, iso);
    const at = fromISODate(iso);
    at.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
    if (at > now) return { at, iso, minutes };
  }
  throw new Error('brak alarmu w ciągu 3 dni');
}
