import { Platform } from 'react-native';

/** Browsers can read a saved preference synchronously, avoiding a first-paint flash. */
export function webPreference<T>(key: string, parse: (value: unknown) => T, fallback: T) {
  if (Platform.OS !== 'web' || typeof localStorage === 'undefined') return fallback;
  try {
    return parse(JSON.parse(localStorage.getItem('pils:' + key) || 'null'));
  } catch {
    return fallback;
  }
}
