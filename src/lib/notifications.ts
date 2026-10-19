import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';

export const supportsPush = true;
export const pushUnavailableMessage = 'Install the latest app to enable push alerts.';
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});
export async function pushToken(
  requestPermission: boolean,
  devicePushToken?: Notifications.DevicePushToken,
): Promise<string | null> {
  if (Platform.OS === 'android')
    await Notifications.setNotificationChannelAsync('group-activity', {
      name: 'Group activity',
      importance: Notifications.AndroidImportance.HIGH,
    });
  let permission = await Notifications.getPermissionsAsync();
  if (!permission.granted && requestPermission)
    permission = await Notifications.requestPermissionsAsync();
  if (!permission.granted) {
    if (requestPermission)
      throw new Error('Allow notifications in your phone settings to receive group alerts.');
    return null;
  }
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) throw new Error('Notifications are not configured in this build.');
  return (await Notifications.getExpoPushTokenAsync({ projectId, devicePushToken })).data;
}
export function observeNotifications(open: (groupId: string) => void) {
  const handle = (response: Notifications.NotificationResponse) => {
    const groupId = response.notification.request.content.data?.groupId;
    if (typeof groupId === 'string' && /^[a-f0-9]{64}$/.test(groupId)) {
      open(groupId);
      Notifications.clearLastNotificationResponse();
    }
  };
  const subscription = Notifications.addNotificationResponseReceivedListener(handle);
  const last = Notifications.getLastNotificationResponse();
  if (last) handle(last);
  return () => subscription.remove();
}

export function observePushTokenChanges(changed: (token: Notifications.DevicePushToken) => void) {
  const subscription = Notifications.addPushTokenListener(changed);
  return () => subscription.remove();
}
