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

const entries: Record<string, string | Record<Language, Record<'one' | 'other', string>>> =
  messages;

// English is the key and Bokmål the value. Only plurals carry explicit en/nb forms.
function translate(source: string, language: Language, values: TranslationValues) {
  const entry = entries[source];
  const text =
    typeof entry === 'string'
      ? language === 'en'
        ? source
        : entry
      : entry[language][values.count === 1 ? 'one' : 'other'];
  return interpolate(text, values);
}
function interpolate(text: string, values: TranslationValues) {
  return text.replace(/%\{(\w+)\}/g, (token, name) =>
    Object.hasOwn(values, name) ? String(values[name]) : token,
  );
}

export function createTranslator(language: Language) {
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
            ? translate(message, language, values)
            : message;
          return translated + translate(savedSuffix, language, values);
        }
        return interpolate(source, values);
      }
      return translate(source, language, values);
    },
    number: (value: number) => number.format(value),
  };
}

export type Translator = ReturnType<typeof createTranslator>['t'];
