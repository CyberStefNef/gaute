import { AppState, Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import {
  createNotificationConsumer,
  foregroundNotificationBehavior,
  NotificationPermissionError,
  notificationPermissionAction,
} from './notification-policy';

export const supportsPush = true;
export const pushUnavailableMessage = 'Install the latest app to enable push alerts.';
let visibleGroupId: string | null = null;
export function showNotificationGroup(groupId: string | null) {
  visibleGroupId = groupId;
  return () => {
    if (visibleGroupId === groupId) visibleGroupId = null;
  };
}
Notifications.setNotificationHandler({
  handleNotification: async (notification) =>
    foregroundNotificationBehavior(
      notification.request.content.data,
      visibleGroupId,
      AppState.currentState === 'active',
    ),
});
function allowsNotifications(permission: Notifications.NotificationPermissionsStatus) {
  return (
    permission.granted ||
    permission.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL
  );
}
export async function notificationSettingsRequired() {
  const permission = await Notifications.getPermissionsAsync();
  return !allowsNotifications(permission) && !permission.canAskAgain;
}
export async function pushToken(
  requestPermission: boolean,
  devicePushToken?: Notifications.DevicePushToken,
): Promise<string | null> {
  if (Platform.OS === 'android')
    await Notifications.setNotificationChannelAsync('social-activity', {
      name: 'Friends and private plans',
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  if (Platform.OS === 'android')
    await Notifications.setNotificationChannelAsync('group-activity', {
      name: 'Group activity',
      importance: Notifications.AndroidImportance.HIGH,
    });
  let permission = await Notifications.getPermissionsAsync();
  const action = notificationPermissionAction(
    allowsNotifications(permission),
    permission.canAskAgain,
    requestPermission,
  );
  if (action === 'settings') throw new NotificationPermissionError(true);
  if (action === 'request') permission = await Notifications.requestPermissionsAsync();
  if (!allowsNotifications(permission)) {
    if (requestPermission) throw new NotificationPermissionError(!permission.canAskAgain);
    return null;
  }
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) throw new Error('Notifications are not configured in this build.');
  return (await Notifications.getExpoPushTokenAsync({ projectId, devicePushToken })).data;
}
export function observeNotifications(open: (groupId: string) => void, openSocial?: () => void) {
  const consume = createNotificationConsumer(
    open,
    () => Notifications.clearLastNotificationResponse(),
    openSocial,
  );
  const handle = (response: Notifications.NotificationResponse) => {
    if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    try {
      consume(response.notification.request.identifier, response.notification.request.content.data);
    } catch {
      // Keep cold-start responses if routing fails; never log their private payload.
    }
  };
  const subscription = Notifications.addNotificationResponseReceivedListener(handle);
  try {
    const last = Notifications.getLastNotificationResponse();
    if (last) handle(last);
  } catch {
    // A native response read failure must not disable the live response listener.
  }
  return () => subscription.remove();
}

export function observePushTokenChanges(changed: (token: Notifications.DevicePushToken) => void) {
  const subscription = Notifications.addPushTokenListener(changed);
  return () => subscription.remove();
}
