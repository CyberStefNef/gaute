import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState, Platform } from 'react-native';
import { useLocales } from 'expo-localization';
import { readState, writeState } from './storage';
import { useTranslation } from './language';
import {
  BUNDLED_RATES,
  currencyPreference,
  DEFAULT_CURRENCY_PREFERENCE,
  deviceCurrency,
  displayPrice,
  parseExchangeRates,
  validCachedRates,
  type CurrencyPreference,
  type ExchangeRates,
} from './currency';

const STORAGE_KEY = 'currency';
const RATES_KEY = 'exchange-rates';
function initialPreference() {
  if (Platform.OS !== 'web' || typeof localStorage === 'undefined')
    return DEFAULT_CURRENCY_PREFERENCE;
  try {
    return currencyPreference(JSON.parse(localStorage.getItem('pils:' + STORAGE_KEY) || 'null'));
  } catch {
    return DEFAULT_CURRENCY_PREFERENCE;
  }
}

function useCurrencyValue() {
  const locales = useLocales();
  const { number } = useTranslation();
  const detectedCurrency = deviceCurrency(locales[0]?.currencyCode, locales[0]?.regionCode);
  const [preference, updatePreference] = useState(initialPreference);
  const [rates, setRates] = useState<ExchangeRates>(BUNDLED_RATES);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const revision = useRef(0),
    writes = useRef(Promise.resolve());
  const currency = preference.currency || detectedCurrency || 'EUR';
  const target = preference.mode === 'personal' ? currency : null;

  useEffect(() => {
    let active = true;
    const request = revision.current;
    void Promise.all([readState(STORAGE_KEY), readState(RATES_KEY)])
      .then(([saved, cached]) => {
        if (!active) return;
        if (request === revision.current) updatePreference(currencyPreference(saved));
        setRates(validCachedRates(cached) || BUNDLED_RATES);
      })
      .catch(() => {
        if (active) setError('Currency settings could not be loaded. Choose again to save them.');
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!ready || !target) return;
    let active = true;
    let controller: AbortController | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    function refresh() {
      if (Date.now() - rates.fetchedAt < 86400000) return;
      controller?.abort();
      clearTimeout(timeout);
      controller = new AbortController();
      const signal = controller.signal;
      timeout = setTimeout(() => controller?.abort(), 12000);
      void fetch('https://api.frankfurter.dev/v2/rates?base=EUR&quotes=SEK,NOK,DKK,USD', { signal })
        .then((response) => {
          if (!response.ok) throw new Error('Exchange rates unavailable');
          return response.json();
        })
        .then((value) => {
          const latest = parseExchangeRates(value);
          if (!latest || !active || signal.aborted) return;
          setRates(latest);
          void writeState(RATES_KEY, latest).catch(() => {});
        })
        .catch(() => {
          /* Saved reference rates remain available offline. */
        });
    }
    refresh();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    const interval = setInterval(refresh, 86400000);
    return () => {
      active = false;
      subscription.remove();
      clearInterval(interval);
      controller?.abort();
      clearTimeout(timeout);
    };
  }, [ready, target, rates.fetchedAt]);

  const setPreference = useCallback((value: CurrencyPreference) => {
    const request = ++revision.current;
    const next = currencyPreference(value);
    updatePreference(next);
    setError('');
    writes.current = writes.current.catch(() => {}).then(() => writeState(STORAGE_KEY, next));
    void writes.current.catch(() => {
      if (request === revision.current)
        setError('Currency settings could not be saved. Try again.');
    });
  }, []);
  const price = useCallback(
    (amount: number, source: string) => displayPrice(amount, source, target, rates),
    [target, rates],
  );
  const format = useCallback(
    (amount: number, source: string) => {
      const value = price(amount, source);
      return `${number(value.amount)} ${value.currency}`;
    },
    [price, number],
  );
  return useMemo(
    () => ({
      preference,
      setPreference,
      currency,
      detectedCurrency,
      price,
      format,
      rates,
      error,
      ready,
    }),
    [preference, setPreference, currency, detectedCurrency, price, format, rates, error, ready],
  );
}
const CurrencyContext = createContext<ReturnType<typeof useCurrencyValue> | null>(null);
export function CurrencyProvider({ children }: { children: React.ReactNode }) {
  const value = useCurrencyValue();
  return (
    <CurrencyContext.Provider value={value}>
      {value.ready ? children : null}
    </CurrencyContext.Provider>
  );
}
export function useCurrency() {
  const value = useContext(CurrencyContext);
  if (!value) throw new Error('useCurrency must be used inside CurrencyProvider');
  return value;
}
