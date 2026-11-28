import { reducesDisclosure } from './group-privacy-actions';
import { uniqueId } from './unique-id';
import { ConvexClient, ConvexHttpClient } from 'convex/browser';
import {
  makeFunctionReference,
  getFunctionName,
  type FunctionReference,
  type FunctionArgs,
  type FunctionReturnType,
} from 'convex/server';
import { ConvexError } from 'convex/values';
import { socialRequestError as safeError } from './group-client';
import { readState, writeState } from './storage';
import { createPrivacyQueue, type PrivacyRestriction } from './social-privacy-queue';
import { socialQueueLock } from './social-queue-coordination';
import { createVisitJournal, type VisitInput } from './social-visit-journal';
import { createGuestSessionCoordinator } from './social-session';
import { identityPairDestination } from './identity-pair-destination';
import { identityStorageLock } from './identity-storage-lock';
import { privateSyncDrains } from './private-sync-drains';
import { privateLocalLock } from './private-local-edits';
import { identityTransitions, type IdentityTransition } from './identity-transition';
import { privateRecoveryVersionKey, type PrivateRecoveryIndex } from './private-recovery-versions';

type Transport = {
  getSession: () => Promise<{ data: { user: { id: string } } | null; error: unknown }>;
  createAnonymousSession: () => Promise<void>;
  token: () => Promise<string>;
  hasCredential: () => boolean | Promise<boolean>;
  assertHealthy: () => void;
  recover?: (provider: 'google' | 'apple') => Promise<void>;
};
type IntentHint = {
  operationId: string;
  kind: 'available' | 'heading';
  occurredAt: number;
  expiresAt: number;
  venueName: string | null;
  venueId: string | null;
  eta: number | null;
};
export function createSocialAuthRuntime(address: string, auth: Transport) {
  const transitions = identityTransitions(address, { read: readState, write: writeState });
  const deletionKey = `socialDeletion:${new URL(address).origin}`;
  let deleting = false;
  const checkpointKey = `socialIdentity:${new URL(address).origin}`;
  let reactive: ConvexClient | undefined;
  let reactiveGeneration = 0;
  function closeReactive() {
    reactiveGeneration++;
    void reactive?.close();
    reactive = undefined;
  }
  function authenticateReactive() {
    reactive?.setAuth(async () => {
      try {
        return (await authorized()).token;
      } catch {
        return null;
      }
    });
  }
  function reactiveClient() {
    if (!reactive) {
      reactive = new ConvexClient(address, { unsavedChangesWarning: false });
      authenticateReactive();
    }
    return reactive;
  }
  async function assertGameOwner(owner: string | undefined, generation: number) {
    const transition = await transitions.read();
    const deletion = await readState(deletionKey);
    const checkpoint = await readState<{ kind: string; personId?: string }>(checkpointKey);
    auth.assertHealthy();
    if (
      transition ||
      deleting ||
      deletion ||
      !owner ||
      owner !== expectedPerson ||
      generation !== reactiveGeneration ||
      checkpoint?.kind !== 'owned' ||
      checkpoint.personId !== owner
    )
      throw new ConvexError('Identity changed. Reconnect explicitly.');
  }
  let expectedPerson: string | undefined;
  let prepareGroups: (() => Promise<void>) | undefined;
  const syncDrains = privateSyncDrains();
  async function ensureGroups() {
    if (!prepareGroups)
      throw new ConvexError('Group privacy is loading. Reconnect before sharing.');
    await prepareGroups();
  }
  async function authorized(forDeletion = false) {
    if (!forDeletion && (await transitions.read()))
      throw new ConvexError('Finish your identity transition before sharing.');
    if (!forDeletion && (deleting || (await readState(deletionKey))))
      throw new ConvexError('Deletion has started. This identity cannot share again.');
    const token = await auth.token();
    auth.assertHealthy();
    const client = new ConvexHttpClient(address, {
      logger: false,
      fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(12000) }),
    });
    client.setAuth(token);
    if (expectedPerson && !forDeletion) {
      const owner = await client.query(
        makeFunctionReference<'query', Record<string, never>, { id: string }>('people:me'),
        {},
      );
      if (owner.id !== expectedPerson) throw Error('Identity changed. Reconnect explicitly.');
    }
    return { client, token };
  }
  async function http(owner = expectedPerson) {
    const client = (await authorized()).client;
    const mutate = client.mutation.bind(client);
    client.mutation = ((
      ref: FunctionReference<'mutation'>,
      args: Record<string, unknown>,
      options?: any,
    ) =>
      mutate(
        ref,
        owner && getFunctionName(ref) !== 'people:ensure'
          ? { ...args, _expectedPersonId: owner }
          : args,
        options,
      )) as typeof client.mutation;
    return client;
  }
  const pairDestinationKey = `identityPairDestination:${new URL(address).origin}`;
  const pairDestination = identityPairDestination({
    read: () => readState(pairDestinationKey),
    write: (value) => writeState(pairDestinationKey, value),
    previousUser: async () => (await readState<{ userId?: string }>(checkpointKey))?.userId ?? null,
    session: async () => {
      const result = await auth.getSession();
      auth.assertHealthy();
      if (result.error) throw Error('The destination connection is unavailable.');
      return result.data ? { userId: result.data.user.id } : null;
    },
    create: auth.createAnonymousSession,
    healthy: auth.assertHealthy,
    ensureOwner: async () =>
      (await authorized(true)).client.mutation(
        makeFunctionReference<'mutation'>('people:ensure'),
        {},
      ),
  });
  const coordinator = createGuestSessionCoordinator({
    readCheckpoint: () => readState(checkpointKey),
    writeCheckpoint: (value) => writeState(checkpointKey, value),
    hasCredential: auth.hasCredential,
    assertCredentialStorage: auth.assertHealthy,
    getSession: async () => {
      const result = await auth.getSession();
      auth.assertHealthy();
      if (result.error) throw Error('Session unavailable.');
      return result.data ? { userId: result.data.user.id } : null;
    },
    createAnonymousSession: auth.createAnonymousSession,
    ensureOwner: async () =>
      (await http()).mutation(
        makeFunctionReference<'mutation', Record<string, never>, string>('people:ensure'),
        {},
      ),
  });
  let privacy: ReturnType<typeof createPrivacyQueue> | undefined;
  let visits: ReturnType<typeof createVisitJournal> | undefined;
  let preparing: Promise<void> | undefined;
  let queueKey = '';
  let ghostCache: {
    mode: 'off' | 'tonight' | 'indefinite';
    until: number | null;
    privacyRevision: number;
    timeZone: string | null;
  } | null = null;
  const listeners = new Set<() => void>();
  let intentCache: IntentHint | null = null;
  function saveIntent(value: IntentHint | null) {
    intentCache = value;
    void writeState(`${queueKey}:lastIntent`, value).catch(() => {});
    for (const listener of listeners) listener();
  }
  function saveGhost(value: NonNullable<typeof ghostCache>) {
    if (ghostCache && ghostCache.privacyRevision > value.privacyRevision) return;
    ghostCache = value;
    void writeState(`${queueKey}:lastGhost`, value).catch(() => {});
    for (const listener of listeners) listener();
  }
  async function preparePrivateState(personId?: string) {
    if (privacy && visits) return;
    if (!personId) {
      const saved = await readState<{ kind: string; personId?: string }>(checkpointKey);
      if (saved?.kind !== 'owned' || !saved.personId) return;
      personId = saved.personId;
    }
    expectedPerson = personId;
    queueKey = `${checkpointKey}:privacy:${personId}`;
    const savedGhost = await readState<unknown>(`${queueKey}:lastGhost`);
    const savedIntent = await readState<IntentHint>(`${queueKey}:lastIntent`);
    if (
      savedIntent &&
      typeof savedIntent.operationId === 'string' &&
      savedIntent.operationId.length <= 80 &&
      ['available', 'heading'].includes(savedIntent.kind) &&
      Number.isSafeInteger(savedIntent.occurredAt) &&
      Number.isSafeInteger(savedIntent.expiresAt) &&
      savedIntent.expiresAt > Date.now() &&
      (savedIntent.venueName === null || typeof savedIntent.venueName === 'string') &&
      (savedIntent.venueId === null || typeof savedIntent.venueId === 'string') &&
      (savedIntent.eta === null || Number.isSafeInteger(savedIntent.eta))
    )
      intentCache = savedIntent;
    if (
      savedGhost &&
      typeof savedGhost === 'object' &&
      'mode' in savedGhost &&
      ['off', 'tonight', 'indefinite'].includes(String(savedGhost.mode)) &&
      'privacyRevision' in savedGhost &&
      Number.isSafeInteger(savedGhost.privacyRevision) &&
      'until' in savedGhost &&
      (savedGhost.until === null || typeof savedGhost.until === 'number') &&
      'timeZone' in savedGhost &&
      (savedGhost.timeZone === null || typeof savedGhost.timeZone === 'string')
    ) {
      try {
        if (savedGhost.timeZone)
          new Intl.DateTimeFormat('en', { timeZone: savedGhost.timeZone }).format(0);
        ghostCache = savedGhost as NonNullable<typeof ghostCache>;
      } catch {
        /* This is only a display hint. Durable restrictions remain in their own validated queue. */
      }
    }
    privacy = createPrivacyQueue({
      read: () => readState<PrivacyRestriction[]>(queueKey),
      write: (pending) => writeState(queueKey, pending),
      lock: (work) => socialQueueLock(queueKey, work),
      send: async (input) => {
        if (input.mode === 'stop-intent') {
          await (
            await http()
          ).mutation(makeFunctionReference<'mutation'>('social:finishIntent'), {
            operationId: input.targetOperationId!,
          });
          if (intentCache?.operationId === input.targetOperationId) saveIntent(null);
          return;
        }
        await ensureGroups();
        const result = await (
          await http()
        ).mutation(makeFunctionReference<'mutation'>('social:restrictGhost'), input);
        saveGhost(result);
        return result;
      },
    });
    privacy.subscribe(() => {
      for (const listener of listeners) listener();
    });
    await privacy.refresh().catch(() => {});
    const visitKey = `${checkpointKey}:visits:${personId}`;
    visits = createVisitJournal({
      read: () => readState(visitKey),
      write: (value) => writeState(visitKey, value),
      lock: (work) => socialQueueLock(visitKey, work),
      beforeFlush: () => privacy!.flush(),
      beforeShare: async () => {
        await ensureGroups();
        await privacy!.assertCanShare();
      },
      create: async (input, privateOnly) =>
        (await http()).mutation(
          makeFunctionReference<'mutation', VisitInput, string | null>(
            privateOnly ? 'social:checkInPrivately' : 'social:checkIn',
          ),
          input,
        ),
      restrict: async (operationId, remove) =>
        (await http()).mutation(
          makeFunctionReference<
            'mutation',
            { operationId: string; remove: boolean },
            { revision: number }
          >('social:restrictVisit'),
          { operationId, remove },
        ),
      reconcile: async (operationIds) =>
        (await http()).query(
          makeFunctionReference<
            'query',
            { operationIds: string[] },
            { revision: number; page: import('./social-visit-journal').CachedVisit[] }
          >('social:reconcileVisits'),
          { operationIds },
        ),
      end: async (operationId) =>
        (await http()).mutation(
          makeFunctionReference<'mutation', { operationId: string }, { revision: number }>(
            'social:finishVisit',
          ),
          { operationId },
        ),
      needsReview: (error) => error instanceof ConvexError,
    });
    visits.subscribe(() => {
      for (const listener of listeners) listener();
    });
    await visits.refresh();
  }
  function preparePrivacy(personId?: string) {
    if (!preparing)
      preparing = preparePrivateState(personId).finally(() => {
        preparing = undefined;
      });
    return preparing;
  }
  async function flushPrivateState() {
    await visits?.flush();
    if (!visits) await privacy?.flush();
  }
  /** Sharing operations wait until privacy changes have reached the server. */
  async function assertMaySend(name: string, fields: Record<string, unknown>) {
    const restriction =
      (name === 'community:consent' && fields.enabled === false) ||
      [
        'socialNotifications:save',
        'socialNotifications:register',
        'socialNotifications:enableAll',
        'socialNotifications:disable',
        'socialNotifications:forget',
        'identity:saveGroups',
        'identity:offer',
        'identity:claim',
        'identity:approve',
        'identity:cancel',
        'identity:renameSession',
        'identity:revokeSession',
        'privateSync:write',
        'social:leave',
        'social:finishVisit',
        'social:stopIntent',
        'social:finishIntent',
        'social:removeFriend',
        'social:setMute',
        'socialSafety:report',
        'socialSafety:reportEvent',
        'personalData:request',
        'social:withdrawVisit',
        'social:restrictVisit',
        'social:readInbox',
        'social:readInboxItems',
        'groupPrivacy:declineFriendInvitation',
        'social:revokeFriendInvite',
        'events:leave',
        'events:cancel',
        'events:setReminder',
        'events:removeMember',
        'events:revokeInvite',
        'calendarAuth:disconnect',
        'calendarAuth:cancel',
        'games:leave',
        'games:end',
      ].includes(name) ||
      (name === 'groupPrivacy:perform' && reducesDisclosure(fields.method, fields.input)) ||
      (name === 'social:setBlock' && fields.blocked === true) ||
      (name === 'events:respond' && fields.response === 'none') ||
      (name === 'events:edit' && fields.state === 'cancelled') ||
      (name === 'social:checkIn' && fields.audience === 'private');
    if (!restriction) {
      await ensureGroups();
      if (!privacy) throw Error('Privacy is loading.');
      try {
        await privacy.assertCanShare();
        await visits?.assertCanShare();
      } catch {
        throw new ConvexError('Waiting for connection to apply privacy changes');
      }
    }
  }
  return {
    registerPrivateSyncStop(stop: () => Promise<void>) {
      return syncDrains.register(stop);
    },
    preparePrivacy,
    async identityDestination() {
      const { client } = await authorized(true),
        session = await auth.getSession();
      auth.assertHealthy();
      if (session.error || !session.data) throw Error('Sign in or pair this device first.');
      const person = await client.query(makeFunctionReference<'query'>('people:me'), {});
      return {
        personId: person.id as string,
        displayName: person.displayName as string,
        userId: session.data.user.id,
      };
    },
    pendingIdentityTransition: () => transitions.read(),
    async prepareIdentityTransition(kind: IdentityTransition['kind']) {
      // Stop subscriptions before touching ownership. Durable owner-scoped
      // journal entries stay with their original profile and are never relabelled.
      await preparing;
      await visits?.refresh();
      const saved = await readState<{ personId?: string }>(checkpointKey);
      await transitions.prepare(kind, saved?.personId ?? null);
      closeReactive();
      await syncDrains.stop();
    },
    async completeIdentityTransition(expected: string, apply: () => Promise<void>) {
      await syncDrains.stop();
      const { client } = await authorized(true),
        session = await auth.getSession();
      auth.assertHealthy();
      if (session.error || !session.data) throw Error('Your live session is unavailable.');
      const authorizedUserId = session.data.user.id;
      const owner = await client.query(makeFunctionReference<'query'>('people:me'), {});
      if (owner.id !== expected) throw Error('The authorized profile changed. Review again.');
      await identityStorageLock(privateLocalLock(address), () =>
        transitions.commit({ personId: owner.id, userId: authorizedUserId }, async () => {
          await apply();
          await writeState(pairDestinationKey, null);
          const deletion = await readState(deletionKey);
          if (deletion) {
            const prior = await readState<{ personId?: string }>(checkpointKey);
            if (!prior?.personId || prior.personId === owner.id)
              throw Error('The deleted identity cannot be restored.');
            const receiptKey = `socialDeletionReceipt:${new URL(address).origin}:${prior.personId}`;
            await writeState(receiptKey, deletion);
            if (JSON.stringify(await readState(receiptKey)) !== JSON.stringify(deletion))
              throw Error('The previous deletion receipt could not be preserved.');
            await writeState(deletionKey, null);
            if (await readState(deletionKey))
              throw Error('The previous deletion marker could not be archived.');
          }
        }),
      );
    },
    async cancelIdentityTransition() {
      const owner = await (
        await authorized(true)
      ).client.query(makeFunctionReference<'query'>('people:me'), {});
      await transitions.cancel(owner.id);
      await writeState(pairDestinationKey, null);
    },
    async recoverIdentity(provider: 'google' | 'apple') {
      if (!(await transitions.read()) || !auth.recover) throw Error('Prepare recovery first.');
      await auth.recover(provider);
      auth.assertHealthy();
    },
    async explicitPairDestination() {
      if ((await transitions.read())?.kind !== 'pair')
        throw Error('Preserve this device before preparing a pairing destination.');
      return identityStorageLock(`pair-destination:${new URL(address).origin}`, pairDestination);
    },
    async claimIdentityPair(id: string, token: string) {
      if ((await transitions.read())?.kind !== 'pair')
        throw Error('Prepare this pairing destination first.');
      return (await authorized(true)).client.mutation(
        makeFunctionReference<'mutation'>('identity:claim'),
        { id, token, confirm: true },
      );
    },
    async acknowledgeIdentityPair(id: string, expectedDestination: string | null) {
      if ((await transitions.read())?.kind !== 'pair')
        throw Error('Save this device before acknowledging transfer.');
      return (await authorized(true)).client.mutation(
        makeFunctionReference<'mutation'>('identity:acknowledge'),
        { id, expectedDestination, credentialsPersisted: true },
      );
    },
    async selectIdentityProfile(personId: string, expectedPersonId: string) {
      if ((await transitions.read())?.kind !== 'switch')
        throw Error('Save this device before switching profiles.');
      return (await authorized(true)).client.mutation(
        makeFunctionReference<'mutation'>('identity:switchProfile'),
        { personId, expectedPersonId },
      );
    },
    async beginIdentityMerge(input: {
      sourceId: string;
      previewHash: string;
      operationId: string;
    }) {
      if ((await transitions.read())?.kind !== 'merge')
        throw Error('Save both local profiles before merging.');
      return (await authorized(true)).client.mutation(
        makeFunctionReference<'mutation'>('identityMerge:begin'),
        {
          sourceId: input.sourceId,
          previewHash: input.previewHash,
          operationId: input.operationId,
          confirm: true,
        },
      );
    },
    async identityMergeStatus(operationId: string) {
      return (await authorized(true)).client.query(
        makeFunctionReference<'query'>('identityMerge:status'),
        { operationId },
      );
    },
    async retryIdentityMerge(operationId: string) {
      return (await authorized(true)).client.mutation(
        makeFunctionReference<'mutation'>('identityMerge:retry'),
        { operationId },
      );
    },
    async approveIdentityPair(id: string, confirmation: string) {
      if ((await transitions.read())?.kind !== 'offer')
        throw Error('Save and pause this source before approving.');
      return (await authorized(true)).client.mutation(
        makeFunctionReference<'mutation'>('identity:approve'),
        { id, confirmation },
      );
    },
    async cancelIdentityPair(id: string) {
      return (await authorized(true)).client.mutation(
        makeFunctionReference<'mutation'>('identity:cancel'),
        { id },
      );
    },
    async finishSourceIdentityPair(id: string, token: string) {
      const receipt = await new ConvexHttpClient(address, { logger: false }).query(
        makeFunctionReference<'query'>('identity:pairReceipt'),
        { id, token },
      );
      if (!['completed', 'expired', 'cancelled'].includes(receipt.state))
        throw Error('The pairing is still active.');
      await transitions.finishOffer();
    },
    async identityPairStatus(id: string) {
      return (await authorized(true)).client.query(
        makeFunctionReference<'query'>('identity:pairingStatus'),
        { id },
      );
    },
    async mergedIdentityOrigins(): Promise<{
      origins: { id: string; mergedAt: number }[];
      revision: number;
    }> {
      return (await authorized(true)).client.query(
        makeFunctionReference<'query'>('identityMerge:origins'),
        {},
      );
    },
    async mapMergedOperations(
      sourceId: string,
      operations: string[],
    ): Promise<
      {
        operationId: string;
        mapped: string;
        namespace: string;
        applied: boolean;
        visit: import('./social-visit-journal').CachedVisit | null;
        removed: boolean;
      }[]
    > {
      return (await authorized(true)).client.query(
        makeFunctionReference<'query'>('identityMerge:mapOperations'),
        { sourceId, operations },
      );
    },
    async restoredPrivateState() {
      return (await authorized(true)).client.query(
        makeFunctionReference<'query'>('privateSync:read'),
        {},
      );
    },
    async restoredGroupAccess(): Promise<import('./identity-group-access').IdentityGroupAccess[]> {
      return (await authorized(true)).client.query(
        makeFunctionReference<'query'>('identity:restoreGroups'),
        {},
      );
    },
    async deleteData() {
      let saved = await readState<{
        version: number;
        operationId: string;
        createdAt: number;
        receipt?: string;
        localOwners?: string[];
      }>(deletionKey);
      if (!saved) {
        await ensureGroups();
        saved = {
          version: 1,
          operationId: uniqueId(),
          createdAt: Date.now(),
        };
        await writeState(deletionKey, saved);
        if (JSON.stringify(await readState(deletionKey)) !== JSON.stringify(saved))
          throw Error('Deletion intent could not be saved. Nothing was requested.');
      }
      if (saved.version !== 1 || !/^[A-Za-z0-9_-]{16,120}$/.test(saved.operationId))
        throw Error('Saved deletion request needs recovery.');
      deleting = true;
      closeReactive();
      await syncDrains.stop();
      if (!saved.receipt) {
        if (!saved.localOwners) {
          if (!expectedPerson)
            throw Error('The original deletion owner must be restored before requesting deletion.');
          const aliases = await (
            await authorized(true)
          ).client.query(makeFunctionReference<'query'>('identityMerge:origins'), {});
          saved = {
            ...saved,
            localOwners: [expectedPerson!, ...aliases.origins.map((row: { id: string }) => row.id)],
          };
          await writeState(deletionKey, saved);
          if (JSON.stringify(await readState(deletionKey)) !== JSON.stringify(saved))
            throw Error(
              'The local deletion inventory could not be saved. Retry before requesting deletion.',
            );
        }
        const result = await (
          await authorized(true)
        ).client.mutation(makeFunctionReference<'mutation'>('personalDeletion:begin'), {
          operationId: saved.operationId,
          confirm: true,
          expectedPersonId: saved.localOwners?.[0] ?? expectedPerson,
        });
        if (!/^[A-Za-z0-9_-]{43}$/.test(result.receipt))
          throw Error('Deletion receipt could not be verified.');
        saved = { ...saved, receipt: result.receipt };
        await writeState(deletionKey, saved);
        if (JSON.stringify(await readState(deletionKey)) !== JSON.stringify(saved))
          throw Error(
            'Deletion is accepted, but its receipt could not be saved. Sharing remains disabled.',
          );
      }
      // Drain any already-running local writer before deleting this owner's cache.
      await visits?.flush();
      await identityStorageLock(privateLocalLock(address), async () => {
        for (const localOwner of saved.localOwners ?? (expectedPerson ? [expectedPerson] : [])) {
          const ownerScope = `${new URL(address).origin}:${localOwner}`;
          const recoveryKey = `privateSync:${ownerScope}`;
          const recoveryIndex = await readState<PrivateRecoveryIndex>(
            recoveryKey + ':recoveryVersions',
          );
          for (const version of recoveryIndex?.entries ?? []) {
            const versionKey = privateRecoveryVersionKey(recoveryKey, version.id);
            await writeState(versionKey, null);
            if ((await readState(versionKey)) !== null)
              throw Error('Local recovery deletion could not be verified. Retry deletion.');
          }
          const draftIndex = `identityMergedGroups:${ownerScope}`;
          const drafts = (await readState<{ sourceId: string }[]>(draftIndex)) ?? [];
          for (const draft of drafts)
            await writeState(`identitySession:${ownerScope}:merge-draft:${draft.sourceId}`, null);
          await writeState(draftIndex, null);
          for (const key of [
            `identitySession:${ownerScope}`,
            `identityGroups:${ownerScope}`,
            `identityLocal:${ownerScope}`,
            `privateSync:${ownerScope}`,
            `privateSync:${ownerScope}:drafts`,
            `privateSync:${ownerScope}:recovery`,
            `${recoveryKey}:recoveryVersions`,
            `${recoveryKey}:recoveryComplete`,
          ]) {
            await writeState(key, null);
            if ((await readState(key)) !== null)
              throw Error('Local profile deletion could not be verified. Retry deletion.');
          }
          const visitKey = `${checkpointKey}:visits:${localOwner}`;
          const localQueueKey = `${checkpointKey}:privacy:${localOwner}`;
          await socialQueueLock(visitKey, () => writeState(visitKey, null));
          await socialQueueLock(localQueueKey, async () => {
            await writeState(localQueueKey, []);
            await writeState(`${localQueueKey}:lastGhost`, null);
            await writeState(`${localQueueKey}:lastIntent`, null);
          });
        }
        const revisionKey = `privateLocalRevision:${new URL(address).origin}`;
        const revision = await readState<{ owner?: string }>(revisionKey);
        if (revision?.owner && saved.localOwners?.includes(revision.owner)) {
          await writeState(revisionKey, null);
          if ((await readState(revisionKey)) !== null)
            throw Error('Local profile deletion could not be verified. Retry deletion.');
        }
      });
      return saved;
    },
    setPrepareGroups(callback: () => Promise<void>) {
      prepareGroups = callback;
      return () => {
        if (prepareGroups === callback) prepareGroups = undefined;
      };
    },
    async adoptGroups(memberships: { token: string; memberToken: string }[]) {
      return (await http()).mutation(makeFunctionReference<'mutation'>('groupPrivacy:adopt'), {
        memberships,
      });
    },
    ensureGroups,
    getGhostSnapshot: () => ghostCache,
    getIntentSnapshot: () => intentCache,
    getPrivacy: () => privacy,
    getVisitJournal: () => visits,
    subscribePrivacy: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async connect() {
      if (await transitions.read())
        return { status: 'recovery-required' as const, reason: 'identity-changed' as const };
      if (await readState(deletionKey)) {
        deleting = true;
        return { status: 'recovery-required' as const, reason: 'deletion-requested' as const };
      }
      await preparePrivacy();
      const result = await coordinator.connect();
      if (result.status === 'active') {
        await preparePrivacy(result.personId);
        // Retry must refresh subscriptions whose authentication failed while
        // offline, without replacing their owner or dropping their listeners.
        authenticateReactive();
        void flushPrivateState();
      }
      return result;
    },
    async restrictGhost(input: PrivacyRestriction) {
      if (!privacy) throw Error('Connect before changing privacy.');
      await privacy.restrict(input);
      void privacy.flush();
    },
    flushPrivacy: flushPrivateState,
    async query<F extends FunctionReference<'query'>>(
      ref: F,
      args: FunctionArgs<F>,
    ): Promise<FunctionReturnType<F>> {
      try {
        const result = await (await http()).query(ref, args);
        if (getFunctionName(ref) === 'social:ghost') saveGhost(result);
        if (getFunctionName(ref) === 'social:intent') saveIntent(result);
        return result;
      } catch (error) {
        throw safeError(error);
      }
    },
    async mutation<F extends FunctionReference<'mutation'>>(
      ref: F,
      args: FunctionArgs<F>,
    ): Promise<FunctionReturnType<F>> {
      const operationOwner = expectedPerson;
      try {
        const name = getFunctionName(ref);
        await assertMaySend(name, args as Record<string, unknown>);
        const result = await (await http(operationOwner)).mutation(ref, args);
        if (name === 'social:setGhost') saveGhost(result);
        return result;
      } catch (error) {
        throw safeError(error);
      }
    },
    async action<F extends FunctionReference<'action'>>(
      ref: F,
      args: FunctionArgs<F>,
    ): Promise<FunctionReturnType<F>> {
      const operationOwner = expectedPerson;
      const generation = reactiveGeneration;
      try {
        const name = getFunctionName(ref);
        // Group games run as actions (see convex/games.ts) and share like mutations.
        const game = name.startsWith('games:');
        if (game) {
          await assertGameOwner(operationOwner, generation);
          await assertMaySend(name, args as Record<string, unknown>);
          await assertGameOwner(operationOwner, generation);
        }
        const fields =
          operationOwner &&
          (game ||
            ['calendarAuth:begin', 'calendarAuth:cancel', 'calendarAuth:disconnect'].includes(name))
            ? { ...args, expectedPersonId: operationOwner }
            : args;
        if (game) {
          const result = await reactiveClient().action(ref, fields);
          // An in-flight response from an old profile must not reach the new UI.
          await assertGameOwner(operationOwner, generation);
          return result;
        }
        return await (await http(operationOwner)).action(ref, fields);
      } catch (error) {
        throw safeError(error);
      }
    },
    watch<F extends FunctionReference<'query'>>(
      ref: F,
      args: FunctionArgs<F>,
      changed: (value: FunctionReturnType<F>) => void,
      error: (value: Error) => void,
      connection?: (connected: boolean) => void,
    ) {
      const client = reactiveClient();
      const generation = reactiveGeneration;
      let active = true;
      const stopConnection = connection
        ? client.subscribeToConnectionState((state) => {
            if (active && !deleting && generation === reactiveGeneration)
              connection(state.isWebSocketConnected);
          })
        : () => {};
      const stop = client.onUpdate(
        ref,
        args,
        (value) => {
          if (deleting || generation !== reactiveGeneration) return;
          if (getFunctionName(ref) === 'social:ghost' && queueKey) {
            saveGhost(value);
          }
          if (getFunctionName(ref) === 'social:intent' && queueKey) saveIntent(value);
          if (getFunctionName(ref) === 'social:history')
            void visits?.mergePage(value).catch(() => {});
          changed(value);
        },
        (value) => error(safeError(value)),
      );
      return () => {
        active = false;
        stop();
        stopConnection();
      };
    },
    close() {
      closeReactive();
      void syncDrains.stop().catch(() => {});
    },
  };
}
export type SocialAuthRuntime = ReturnType<typeof createSocialAuthRuntime>;
