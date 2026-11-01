import * as WebBrowser from 'expo-web-browser';
import Constants from 'expo-constants';

export function calendarReturnTarget(): 'gaute' | 'gaute-dev' {
  const raw = Constants.expoConfig?.scheme,
    scheme = Array.isArray(raw) ? raw[0] : raw;
  if (scheme !== 'gaute' && scheme !== 'gaute-dev')
    throw Error('Calendar authorization requires a Gaute development or installed app build.');
  return scheme;
}
export async function openCalendarAuthorization(url: string) {
  const scheme = calendarReturnTarget();
  const result = await WebBrowser.openAuthSessionAsync(url, `${scheme}:///calendar`);
  return result.type === 'success';
}
