import type { DevicePushToken } from 'expo-notifications';
export const supportsPush = false;
export const pushUnavailableMessage =
  'Push alerts are available in the mobile app. Group activity appears here on the web.';
export async function pushToken(_requestPermission: boolean): Promise<string | null> {
  return null;
}
export function showNotificationGroup(_groupId: string | null) {
  return () => {};
}
export async function notificationSettingsRequired() {
  return false;
}
export function observeNotifications(_open: (groupId: string) => void, _openSocial?: () => void) {
  return () => {};
}
export function observePushTokenChanges(_changed: (token: DevicePushToken) => void) {
  return () => {};
}
