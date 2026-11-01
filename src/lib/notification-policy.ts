export class NotificationPermissionError extends Error {
  constructor(public readonly settingsRequired: boolean) {
    super(
      settingsRequired
        ? 'Allow notifications in your phone settings to receive group alerts.'
        : 'Notification permission was not granted. You can try again.',
    );
  }
}

export function notificationGroupId(data: Record<string, unknown> | undefined) {
  const id = data?.groupId;
  return typeof id === 'string' && /^[a-f0-9]{64}$/.test(id) ? id : null;
}

export function notificationPermissionAction(
  granted: boolean,
  canAskAgain: boolean,
  request: boolean,
) {
  if (granted) return 'granted';
  if (!request) return 'unavailable';
  return canAskAgain ? 'request' : 'settings';
}

export function foregroundNotificationBehavior(
  data: Record<string, unknown> | undefined,
  visibleGroupId: string | null,
  active: boolean,
) {
  const target = notificationGroupId(data);
  const show = !(active && target !== null && target === visibleGroupId);
  return {
    shouldShowBanner: show,
    shouldShowList: show,
    shouldPlaySound: show,
    shouldSetBadge: false,
  };
}

export function createNotificationConsumer(
  open: (groupId: string) => void,
  clear: () => void,
  openSocial?: () => void,
) {
  const handled = new Set<string>();
  return (id: string, data: Record<string, unknown> | undefined) => {
    const group = notificationGroupId(data);
    if (handled.has(id)) return;
    if (data?.socialInbox === true && openSocial) openSocial();
    else if (group) open(group);
    else return; // If navigation fails, leave the response available for another attempt.
    handled.add(id);
    if (handled.size > 100) handled.delete(handled.values().next().value!);
    clear();
  };
}
