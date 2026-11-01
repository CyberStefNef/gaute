import { assertOnlineActionCapacity } from './online-action';
import type { OnlineActionIntent, QueueOperation, SharedSession } from './shared-protocol';

export class DeletedSessionError extends Error {
  constructor() {
    super('This saved group identity was deleted. Reopen an invite to join again.');
  }
}

export type SessionIdentity = Pick<
  SharedSession,
  'baseUrl' | 'token' | 'memberToken' | 'storageGeneration'
>;
export type SessionChanges = {
  added: QueueOperation[];
  accepted: string[];
  forgotten: SessionIdentity[];
  actionsAdded?: OnlineActionIntent[];
  actionsAccepted?: string[];
  pushAdded?: string[];
  pushRemoved?: string[];
  pushSetting?: { token: string | null };
  pushConsent?: { id: string; enabled: boolean };
};
export type SavedIdentity = { key: string; value: Record<string, unknown> };
export type SavedSessions = {
  identities?: Record<string, SavedIdentity>;
  active: string | null;
  sessions: Record<string, SharedSession>;
  revoked: string[];
};
export const sessionIdentity = (session: SessionIdentity) =>
  JSON.stringify([
    session.baseUrl,
    session.token,
    session.memberToken ?? '',
    ...(session.storageGeneration ? [session.storageGeneration] : []),
  ]);

/** Only new operations are inserted. Stale cached outboxes cannot resurrect acknowledgements. */
export function mergeSavedSessions(
  previous: SavedSessions,
  session: SharedSession | null,
  key: string | null,
  changes: SessionChanges,
  forgotten: string[],
): SavedSessions {
  const sessions = { ...previous.sessions };
  const identities = { ...previous.identities };
  // Concurrent fresh joins may have saved more than one generation of a viewer invite.
  const removed = new Set(forgotten);
  for (const identity of changes.forgotten) {
    if (!identity.token.startsWith('view.')) continue;
    for (const [id, saved] of Object.entries(sessions))
      if (saved.baseUrl === identity.baseUrl && saved.token === identity.token) removed.add(id);
    for (const [id, saved] of Object.entries(identities))
      if (saved.key === identity.baseUrl + '#' + identity.token) removed.add(id);
  }
  const revoked = [...new Set([...previous.revoked, ...removed])];
  for (const id of removed) {
    delete sessions[id];
    delete identities[id];
  }
  if (session && key) {
    if (revoked.includes(key)) throw new DeletedSessionError();
    const stored = sessions[key];
    const operations = new Map((stored?.outbox ?? []).map((op) => [op.id, op]));
    for (const op of changes.added) operations.set(op.id, op);
    for (const id of changes.accepted) operations.delete(id);
    const actions = new Map((stored?.onlineActions ?? []).map((intent) => [intent.id, intent]));
    for (const intent of changes.actionsAdded ?? []) actions.set(intent.id, intent);
    for (const id of changes.actionsAccepted ?? []) actions.delete(id);
    assertOnlineActionCapacity([...actions.values()]);
    const pushTokens = new Set(stored?.pushTokens ?? (stored?.pushToken ? [stored.pushToken] : []));
    if (!stored)
      for (const token of session.pushTokens ?? (session.pushToken ? [session.pushToken] : []))
        pushTokens.add(token);
    for (const token of changes.pushAdded ?? []) pushTokens.add(token);
    for (const token of changes.pushRemoved ?? []) pushTokens.delete(token);
    const remoteConsent = session.snapshot.metadata?.myPushConsent;
    let pushConsent = stored?.pushConsent ?? session.pushConsent;
    if (remoteConsent && remoteConsent.revision > (pushConsent?.revision ?? 0))
      pushConsent = remoteConsent;
    if (changes.pushConsent && changes.pushConsent.id !== pushConsent?.id)
      pushConsent = {
        ...changes.pushConsent,
        revision: Math.max(pushConsent?.revision ?? 0, remoteConsent?.revision ?? 0) + 1,
      };
    const pushToken =
      pushConsent?.enabled === false
        ? undefined
        : changes.pushSetting
          ? (changes.pushSetting.token ?? undefined)
          : stored
            ? stored.pushToken
            : session.pushToken;
    sessions[key] = {
      ...session,
      snapshot:
        stored && stored.snapshot.revision > session.snapshot.revision
          ? stored.snapshot
          : session.snapshot,
      outbox: [...operations.values()],
      onlineActions: [...actions.values()],
      pushTokens: [...pushTokens],
      pushConsent,
      pushToken,
      rejectedOperationIds: [
        ...new Set([
          ...(stored?.rejectedOperationIds ?? []),
          ...(session.rejectedOperationIds ?? []),
        ]),
      ].filter((id) => operations.has(id)),
    };
  }
  return { active: key, sessions, identities, revoked };
}
