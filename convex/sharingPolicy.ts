import { ConvexError } from 'convex/values';

// Separate from authentication: operators can stop social disclosure while
// people retain authenticated access to private history and privacy controls.
export function sharingEnabled() {
  return (
    process.env.GAUTE_RESTORE_MODE !== '1' &&
    process.env.GAUTE_SOCIAL_ENABLED === '1' &&
    process.env.GAUTE_SHARING_ENABLED === '1'
  );
}
export function assertSharingEnabled() {
  if (!sharingEnabled())
    throw new ConvexError(
      'Sharing is temporarily unavailable. Private history and privacy controls remain available.',
    );
}

export function assertPersonMayShare(person: { suspendedAt?: number; mergingAt?: number }) {
  assertSharingEnabled();
  if (person.mergingAt !== undefined)
    throw new ConvexError('Identity merge is in progress. Sharing is paused.');
  if (person.suspendedAt !== undefined)
    throw new ConvexError(
      'Sharing is suspended. Private history and privacy controls remain available.',
    );
}
