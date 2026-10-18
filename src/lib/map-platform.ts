import { Platform } from 'react-native';

export function mapsPlatform(): 'apple' | 'android' | 'web' {
  if (Platform.OS === 'ios') return 'apple';
  if (Platform.OS === 'android') return 'android';
  if (
    typeof navigator !== 'undefined' &&
    (/iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1))
  )
    return 'apple';
  return 'web';
}
