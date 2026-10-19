import { Platform } from 'react-native';

/** React Native Web metadata; never forwarded to native view managers. */
export function webAttributes(dataSet: Record<string, string>) {
  return Platform.OS === 'web' ? { dataSet } : {};
}
