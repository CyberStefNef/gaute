import bundledRates from '../data/exchange-rates.json';

export type CurrencyPreference = { mode: 'local' | 'personal'; currency: string | null };
export type ExchangeRates = { date: string; fetchedAt: number; rates: Record<string, number> };
export const DEFAULT_CURRENCY_PREFERENCE: CurrencyPreference = { mode: 'local', currency: null };
export const SUPPORTED_CURRENCIES = ['SEK', 'NOK', 'EUR', 'DKK', 'GBP', 'USD'] as const;
// Bundled reference rates make the selected currency available on first launch and offline.
export const BUNDLED_RATES: ExchangeRates = bundledRates;

export function isCurrencyCode(value: unknown): value is string {
  return typeof value === 'string' && SUPPORTED_CURRENCIES.some((code) => code === value);
}
export function currencyPreference(value: unknown): CurrencyPreference {
  if (!value || typeof value !== 'object') return DEFAULT_CURRENCY_PREFERENCE;
  const saved = value as Partial<CurrencyPreference>;
  return {
    mode: saved.mode === 'personal' ? 'personal' : 'local',
    currency: isCurrencyCode(saved.currency) ? saved.currency : null,
  };
}

// Browsers do not expose the locale currency. Infer it only for known regions;
// an unknown region leaves the choice to the user rather than guessing.
export function deviceCurrency(code?: string | null, region?: string | null): string | null {
  if (isCurrencyCode(code)) return code;
  const regions: Record<string, string> = {
    NO: 'NOK',
    SE: 'SEK',
    DK: 'DKK',
    GB: 'GBP',
    US: 'USD',
  };
  const country = region?.toUpperCase() || '';
  if ('AT BE HR CY EE FI FR DE GR IE IT LV LT LU MT NL PT SK SI ES'.split(' ').includes(country))
    return 'EUR';
  return regions[country] || null;
}

export function createMapPriceFormatter(locale: string) {
  const kroner = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const other = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  return (amount: number, currency: string) =>
    (currency === 'SEK' || currency === 'NOK' || currency === 'DKK' ? kroner : other).format(
      amount,
    );
}

export function parseExchangeRates(value: unknown, now = Date.now()): ExchangeRates | null {
  if (!Array.isArray(value) || !value.length) return null;
  const rates: Record<string, number> = { EUR: 1 };
  const dates: string[] = [];
  for (const row of value) {
    if (
      !row ||
      row.base !== 'EUR' ||
      !isCurrencyCode(row.quote) ||
      typeof row.rate !== 'number' ||
      !Number.isFinite(row.rate) ||
      row.rate <= 0 ||
      typeof row.date !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(row.date)
    )
      continue;
    const timestamp = Date.parse(row.date);
    if (!Number.isFinite(timestamp) || timestamp > now + 86400000) continue;
    rates[row.quote] = row.rate;
    dates.push(row.date);
  }
  if (!SUPPORTED_CURRENCIES.every((code) => rates[code])) return null;
  return { date: dates.sort()[0], fetchedAt: now, rates };
}

export function validCachedRates(value: unknown, now = Date.now()): ExchangeRates | null {
  if (!value || typeof value !== 'object') return null;
  const saved = value as ExchangeRates;
  if (
    typeof saved.fetchedAt !== 'number' ||
    !Number.isFinite(saved.fetchedAt) ||
    saved.fetchedAt > now ||
    !saved.rates ||
    typeof saved.rates !== 'object'
  )
    return null;
  const parsed = parseExchangeRates(
    Object.entries(saved.rates)
      .filter(([quote]) => quote !== 'EUR')
      .map(([quote, rate]) => ({ base: 'EUR', quote, rate, date: saved.date })),
    now,
  );
  return parsed ? { ...parsed, fetchedAt: saved.fetchedAt } : null;
}

export function displayPrice(
  amount: number,
  source: string,
  target: string | null,
  rates: ExchangeRates = BUNDLED_RATES,
) {
  const local = { amount, currency: source, converted: false };
  if (!target || source === target) return local;
  const from = rates.rates[source] || BUNDLED_RATES.rates[source],
    to = rates.rates[target] || BUNDLED_RATES.rates[target];
  if (!Number.isFinite(from) || from <= 0 || !Number.isFinite(to) || to <= 0)
    throw new Error('Unsupported currency');
  return { amount: (amount * to) / from, currency: target, converted: true };
}
