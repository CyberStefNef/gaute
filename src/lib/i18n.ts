import { I18n } from 'i18n-js';
import messages from '../locales/messages.json';

export type Language = 'en' | 'nb';
export type LanguagePreference = 'system' | Language;
export type TranslationValues = Record<string, string | number>;

export function languagePreference(value: unknown): LanguagePreference {
  return value === 'en' || value === 'nb' ? value : 'system';
}

// Country means the device's region setting, never GPS, IP or venue location.
export function languageForCountry(country: string | null | undefined): Language {
  return country?.toUpperCase() === 'NO' ? 'nb' : 'en';
}

export function resolveLanguage(preference: LanguagePreference, country?: string | null): Language {
  return preference === 'system' ? languageForCountry(country) : preference;
}

// Keep the source copy readable in JSON while escaping i18n-js's scope separator.
const messageKey = (source: string) => encodeURIComponent(source).replace(/\./g, '%2E');
// English is the key, Bokmål is the value. Only plurals need explicit en/nb forms.
const catalogue = (language: Language) =>
  Object.fromEntries(
    Object.entries(messages).map(([source, translation]) => [
      messageKey(source),
      typeof translation === 'string'
        ? language === 'en'
          ? source
          : translation
        : translation[language],
    ]),
  );
const translations = { en: catalogue('en'), nb: catalogue('nb') };

export function createTranslator(language: Language) {
  const i18n = new I18n(translations, {
    locale: language,
    defaultLocale: 'en',
    enableFallback: true,
  });
  const locale = language === 'nb' ? 'nb-NO' : 'en-GB';
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  return {
    language,
    locale,
    // Translate only authored interface copy; venue names and user content stay data.
    t(source: string, values: TranslationValues = {}): string {
      const savedSuffix = ' · changes remain saved on this device';
      if (!Object.hasOwn(messages, source)) {
        if (source.endsWith(savedSuffix)) {
          const message = source.slice(0, -savedSuffix.length);
          const translated = Object.hasOwn(messages, message)
            ? i18n.t(messageKey(message), values)
            : message;
          return translated + i18n.t(messageKey(savedSuffix));
        }
        return source;
      }
      return i18n.t(messageKey(source), values);
    },
    number: (value: number) => number.format(value),
  };
}

export type Translator = ReturnType<typeof createTranslator>['t'];
