// Older binaries offer the native upgrade; capable binaries ask for push consent.
// Each choice survives JS updates and restarts. Bump the feature version only
// when another consent decision is needed, rather than on every app release.
export function notificationPromptVersion(supportsPush: boolean) {
  return supportsPush ? 'phone-notifications-v1' : 'phone-notifications-upgrade-v1';
}
export function shouldPromptForNotifications(input: {
  web: boolean;
  shared: boolean;
  readonly: boolean;
  pushEnabled: boolean;
  seenVersion: string | null;
  supportsPush: boolean;
}) {
  return (
    !input.web &&
    input.shared &&
    !input.readonly &&
    !input.pushEnabled &&
    input.seenVersion !== notificationPromptVersion(input.supportsPush)
  );
}
