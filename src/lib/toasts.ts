import type { Language } from './i18n';

export type ToastLanguage = 'Norwegian' | 'Swedish' | 'German' | 'English' | 'Spanish' | 'Finnish';

export type Toast = {
  id: string;
  flag: string;
  /** Message key for the language name. */
  language: ToastLanguage;
  /** Said as is in every app language. */
  toast: string;
  /** Message key explaining the toast. */
  meaning: string;
};

/**
 * Toasts to sign off a shared evening: the plain one per language, then the
 * fun ones people actually shout. Nothing about drinking more or faster.
 * Edit freely; each meaning needs an NB translation in messages.json.
 */
export const TOASTS: readonly Toast[] = [
  { id: 'no-skal', flag: '🇳🇴', language: 'Norwegian', toast: 'Skål!', meaning: 'Cheers' },
  {
    id: 'no-skadle',
    flag: '🇳🇴',
    language: 'Norwegian',
    toast: 'Skål skadle, fudle vert me adle!',
    meaning: 'West Norwegian dialect toast',
  },
  { id: 'se-skal', flag: '🇸🇪', language: 'Swedish', toast: 'Skål!', meaning: 'Cheers' },
  {
    id: 'se-helan',
    flag: '🇸🇪',
    language: 'Swedish',
    toast: 'Helan går!',
    meaning: 'The classic first snaps toast',
  },
  { id: 'de-prost', flag: '🇩🇪', language: 'German', toast: 'Prost!', meaning: 'Cheers' },
  {
    id: 'de-prosit',
    flag: '🇩🇪',
    language: 'German',
    toast: 'Ein Prosit der Gemütlichkeit!',
    meaning: 'A toast to good cheer, sung at Oktoberfest',
  },
  {
    id: 'de-zicke',
    flag: '🇩🇪',
    language: 'German',
    toast: 'Zicke zacke, zicke zacke, hoi hoi hoi!',
    meaning: 'The beer-hall chant',
  },
  {
    id: 'de-zumitte',
    flag: '🇩🇪',
    language: 'German',
    toast: 'Zumitte, zumtitte, zumzack, tack tack!',
    meaning: 'Table chant',
  },
  { id: 'en-cheers', flag: '🇬🇧', language: 'English', toast: 'Cheers!', meaning: 'Cheers' },
  {
    id: 'en-big-ears',
    flag: '🇬🇧',
    language: 'English',
    toast: 'Cheers, big ears!',
    meaning: 'Playful British reply',
  },
  {
    id: 'en-mud',
    flag: '🇬🇧',
    language: 'English',
    toast: 'Here’s mud in your eye!',
    meaning: 'Old-fashioned toast',
  },
  {
    id: 'es-salud',
    flag: '🇪🇸',
    language: 'Spanish',
    toast: '¡Salud!',
    meaning: 'Cheers, literally “health”',
  },
  {
    id: 'es-arriba',
    flag: '🇪🇸',
    language: 'Spanish',
    toast: '¡Arriba, abajo, al centro y pa’ dentro!',
    meaning: 'Up, down, to the middle and in',
  },
  { id: 'fi-kippis', flag: '🇫🇮', language: 'Finnish', toast: 'Kippis!', meaning: 'Cheers' },
  {
    id: 'fi-terveydeksi',
    flag: '🇫🇮',
    language: 'Finnish',
    toast: 'Terveydeksi!',
    meaning: 'To your health',
  },
];

const OWN: Record<Language, ToastLanguage> = { en: 'English', nb: 'Norwegian' };

/** The app language's own toasts first, then the rest in the list order. */
export function toastsFor(language: Language): Toast[] {
  const own = OWN[language];
  return [
    ...TOASTS.filter((toast) => toast.language === own),
    ...TOASTS.filter((toast) => toast.language !== own),
  ];
}

/** Any toast but the current one, for "Surprise me", so every press changes it. */
export function randomToast(
  random: () => number = Math.random,
  current: Toast | null = null,
): Toast {
  const choices = TOASTS.filter((toast) => toast.id !== current?.id);
  return choices[Math.min(choices.length - 1, Math.floor(random() * choices.length))];
}

/** How a toast is written on a shared evening. */
export const toastLine = (toast: Toast) => `${toast.toast} ${toast.flag}`;
