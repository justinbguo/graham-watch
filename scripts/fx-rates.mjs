export const FRANKFURTER_URL = 'https://api.frankfurter.app/latest?from=USD';

export function usdCentsFromRate(priceCents, usdPerUnit) {
  if (typeof priceCents !== 'number' || !Number.isFinite(priceCents)) return null;
  if (typeof usdPerUnit !== 'number' || !Number.isFinite(usdPerUnit) || usdPerUnit <= 0) return null;
  return Math.round(priceCents * usdPerUnit);
}

export function parseFrankfurter(payload) {
  if (!payload || payload.base !== 'USD' || typeof payload.date !== 'string' || !payload.date) return null;
  if (!payload.rates || typeof payload.rates !== 'object' || Array.isArray(payload.rates)) return null;
  const rows = [];
  for (const [currency, rate] of Object.entries(payload.rates)) {
    if (!/^[A-Z]{3}$/.test(currency)) continue;
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) continue;
    rows.push({
      currency,
      usd_per_unit: 1 / rate,
      fetched_on: payload.date,
    });
  }
  return rows.length ? { date: payload.date, rows } : null;
}

export async function fetchFrankfurter(fetchImpl = fetch, timeoutMs = 10_000) {
  const response = await fetchImpl(FRANKFURTER_URL, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) return null;
  return parseFrankfurter(await response.json());
}
