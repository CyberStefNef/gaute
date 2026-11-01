import { pendingGhostMode, type PrivacyQueueState } from '../lib/social-privacy-queue';
import { resolveSocialNight } from '../lib/social-night';

type GhostSnapshot = {
  mode: 'off' | 'tonight' | 'indefinite';
  until: number | null;
  timeZone: string | null;
  privacyRevision: number;
};

/** Presentation of acknowledged server state plus restrictive local work. Never predicts an off. */
export function ghostControlState({
  server,
  cached,
  privacy,
  now,
  connected,
  canQueue,
  busy,
  queryError,
}: {
  server?: GhostSnapshot;
  cached: GhostSnapshot | null;
  privacy: PrivacyQueueState;
  now: number;
  connected: boolean;
  canQueue: boolean;
  busy: boolean;
  queryError: string;
}) {
  const latest =
    cached && (!server || cached.privacyRevision > server.privacyRevision) ? cached : server;
  const localMode = pendingGhostMode(privacy, now);
  const acknowledgedActive = Boolean(
    latest && latest.mode !== 'off' && (latest.until === null || latest.until > now),
  );
  const mode =
    localMode === 'indefinite' || (acknowledgedActive && latest?.mode === 'indefinite')
      ? 'indefinite'
      : localMode === 'tonight' || acknowledgedActive
        ? 'tonight'
        : 'off';
  const queuedTonight = privacy.pending
    .filter(
      (row) =>
        row.mode === 'tonight' && resolveSocialNight(row.occurredAt, row.timeZone).expiresAt > now,
    )
    .sort(
      (a, b) =>
        resolveSocialNight(b.occurredAt, b.timeZone).expiresAt -
        resolveSocialNight(a.occurredAt, a.timeZone).expiresAt,
    )[0];
  const queuedUntil = queuedTonight
    ? resolveSocialNight(queuedTonight.occurredAt, queuedTonight.timeZone).expiresAt
    : 0;
  const serverUntil = acknowledgedActive && latest?.mode === 'tonight' ? (latest.until ?? 0) : 0;
  const timeZone =
    queuedTonight && queuedUntil > serverUntil ? queuedTonight.timeZone : latest?.timeZone;
  const active = mode !== 'off';
  return {
    latest,
    mode,
    active,
    until: mode === 'tonight' ? Math.max(queuedUntil, serverUntil) : null,
    timeZone,
    pending: privacy.pending.length > 0,
    canTurnOff: Boolean(
      connected &&
      server &&
      !queryError &&
      privacy.ready &&
      !privacy.pending.length &&
      !privacy.saving &&
      !busy,
    ),
    canRestrict: Boolean(canQueue && !privacy.saving && !busy),
  };
}
