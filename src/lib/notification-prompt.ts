// Older binaries offer the native upgrade; capable binaries ask for push consent.
// Each choice survives JS updates and restarts. Bump the feature version only
// when another consent decision is needed, rather than on every app release.
export function notificationPromptVersion(supportsPush: boolean) {
  return supportsPush ? 'phone-notifications-v2' : 'phone-notifications-upgrade-v1';
}
export function shouldPromptForNotifications(input: {
  web: boolean;
  seenVersion: string | null;
  supportsPush: boolean;
}) {
  return !input.web && input.seenVersion !== notificationPromptVersion(input.supportsPush);
}

export const allNotificationConsentKey = 'allNotificationConsent';
export type AllNotificationConsent = { personId: string; socialPending: boolean };
type NotificationSetupScope = {
  personId: string;
  enableSocial: (token: string) => Promise<void>;
  group: {
    shared: boolean;
    readonly: boolean;
    pushEnabled: boolean;
    pendingPushRegistration: boolean;
    pushConsentId?: string;
    enablePush: (token: string, expectedConsentId: null) => Promise<void>;
  };
};

// Reconcile only the explicit all-alerts choice. A later category change or
// per-group opt-out must never be overwritten by startup or token renewal.
export async function completeNotificationSetup(input: {
  read: () => Promise<AllNotificationConsent | null>;
  write: (value: AllNotificationConsent) => Promise<void>;
  token: (requestPermission: boolean) => Promise<string | null>;
  current: () => NotificationSetupScope | null;
  requestPermission: boolean;
}) {
  const consent = await input.read(),
    scope = input.current();
  if (!consent || !scope || consent.personId !== scope.personId) return;
  const needsGroup = (group: NotificationSetupScope['group']) =>
    group.shared &&
    !group.readonly &&
    !group.pushEnabled &&
    !group.pendingPushRegistration &&
    !group.pushConsentId;
  if (!consent.socialPending && !needsGroup(scope.group)) return;
  const token = await input.token(input.requestPermission);
  if (!token || input.current()?.personId !== scope.personId) return;
  if (consent.socialPending) {
    await scope.enableSocial(token);
    await input.write({ ...consent, socialPending: false });
  }
  const current = input.current(),
    group = current?.group;
  if (current?.personId === scope.personId && group && needsGroup(group))
    await group.enablePush(token, null);
}
