import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { useLocales } from 'expo-localization';
import { readState, writeState } from './storage';
import { regionalLocale } from './regional-format';
import { privateLocalEdit } from './private-local-edits';
import {
  createTranslator,
  languagePreference,
  resolveLanguage,
  type LanguagePreference,
} from './i18n';

const STORAGE_KEY = 'language';
function initialPreference(): LanguagePreference {
  if (Platform.OS !== 'web' || typeof localStorage === 'undefined') return 'system';
  try {
    return languagePreference(JSON.parse(localStorage.getItem('pils:' + STORAGE_KEY) || 'null'));
  } catch {
    return 'system';
  }
}

type LanguageContextValue = ReturnType<typeof createTranslator> & {
  preference: LanguagePreference;
  setPreference: (preference: LanguagePreference, synchronized?: boolean) => void;
  error: string;
  flushPreference: () => Promise<void>;
};
const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const locales = useLocales();
  const country = locales[0]?.regionCode;
  const [preference, updatePreference] = useState(initialPreference);
  const [ready, setReady] = useState(Platform.OS === 'web');
  const [error, setError] = useState('');
  const writes = useRef(Promise.resolve());
  const revision = useRef(0);

  useEffect(() => {
    let active = true;
    const request = revision.current;
    void readState<unknown>(STORAGE_KEY)
      .then((value) => {
        if (active && request === revision.current) updatePreference(languagePreference(value));
      })
      .catch(() => {
        if (active && request === revision.current)
          setError('Language preference could not be loaded. Choose a language to save it again.');
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const language = resolveLanguage(preference, country);
  const translator = useMemo(() => createTranslator(language), [language]);
  const formatLocale = regionalLocale(locales[0]?.languageTag, country, translator.locale);
  const regionalNumber = useMemo(
    () => new Intl.NumberFormat(formatLocale, { maximumFractionDigits: 1 }),
    [formatLocale],
  );
  useEffect(() => {
    if (Platform.OS === 'web') document.documentElement.lang = translator.locale;
  }, [translator.locale]);

  function setPreference(value: LanguagePreference, synchronized = false) {
    const apply = () => {
      const request = ++revision.current;
      updatePreference(value);
      setError('');
      writes.current = writes.current
        .catch(() => {})
        .then(async () => {
          await writeState(STORAGE_KEY, value);
          if ((await readState(STORAGE_KEY)) !== value)
            throw Error('Your language preference could not be saved.');
        });
      void writes.current.catch(() => {
        if (request === revision.current)
          setError('Language preference could not be saved. Try again.');
      });
      return writes.current;
    };
    if (synchronized) apply();
    else
      privateLocalEdit(
        apply,
        (data) => ({
          ...data,
          settings: { ...data.settings, language: value },
        }),
        { settings: { language: preference } },
      );
  }

  return (
    <LanguageContext.Provider
      value={{
        ...translator,
        locale: formatLocale,
        number: (value) => regionalNumber.format(value),
        preference,
        setPreference,
        flushPreference: () => writes.current,
        error,
      }}
    >
      {ready ? children : null}
    </LanguageContext.Provider>
  );
}

export function useTranslation() {
  const context = useContext(LanguageContext);
  if (!context) throw new Error('useTranslation must be used inside LanguageProvider');
  return context;
}
