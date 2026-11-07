import { relocatePreviewGroups } from './saved-group-origin';
import { chooseDeviceGroupAccess, type IdentityGroupAccess } from './identity-group-access';
import {
  DeletedSessionError,
  sessionIdentity,
  type SessionChanges,
  type SessionIdentity,
} from './shared-session-state';
import { reorderPlannedBar } from './tonight';
import {
  canonicalActionInput,
  assertOnlineActionCapacity,
  OnlineActionCapacityError,
  presenceActionState,
  ratingActionState,
  ratingStartActionState,
  invitationActionState,
} from './online-action';
import {
  groupBackend,
  groupOperationPrivacy,
  shareGroupPaymentDetails,
  GroupRequestError,
  type GroupBackend,
  type GroupMethod,
  type Credentials,
} from './group-client';
import {
  SHARED_BASE_URL,
  applyOperations,
  parseInvite,
  visibleItems,
  isViewToken,
  isInviteToken,
  inviteUrl,
  type QueueOperation,
  type QueueSnapshot,
  type SharedSession,
  type SavedGroupRoute,
  type ContentReport,
  type OnlineActionIntent,
} from './shared-protocol';
import type { PlannedBeer } from './domain';
import type { RoutePlan } from './routes';
import { assertShareableRoute, hasGpsRouteEndpoint } from './route-privacy';
import { safeSharedText, SHARED_CONTENT_ERROR } from './content-safety';
export type SharedStatus = 'personal' | 'syncing' | 'synced' | 'offline';
/**
 * Whether this activation has reached the group service. `connecting` covers
 * startup, identity restoration and the first subscription; only losing an
 * established connection is `disconnected`. Notices must not call the first
 * attempt an outage.
 */
export type SharedConnection = 'connecting' | 'connected' | 'disconnected';
type GroupIdentity = Pick<
  SharedSession,
  | 'memberToken'
  | 'adminToken'
  | 'memberId'
  | 'memberName'
  | 'viewToken'
  | 'pushToken'
  | 'pushTokens'
  | 'pushConsent'
  | 'storageGeneration'
  | 'pendingJoin'
  | 'pendingCreate'
  | 'onlineActions'
> & { notificationGroupId?: string };
type RememberedGroup = GroupIdentity & { label?: string; saved?: boolean };
export type SavedGroup = {
  invite: string;
  label: string;
  memberName: string;
  current: boolean;
  saved?: boolean;
};
type MemberResponse = { memberToken: string; memberId: string; snapshot: QueueSnapshot };
const unique = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
export type SharedQueueDependencies = Pick<GroupBackend, 'request' | 'subscribe' | 'close'> & {
  persistSession?: (
    session: SharedSession | null,
    changes: SessionChanges,
  ) => Promise<SharedSession | null>;
  replaceGroups?: (groups: Record<string, unknown>) => Promise<void>;
  readState: <T>(key: string) => Promise<T | null>;
  writeState: (key: string, value: unknown) => Promise<void>;
};
const defaults: SharedQueueDependencies = {
  persistSession: async (session, changes) =>
    (await import('./storage')).persistSharedSession(session, changes),
  replaceGroups: async (groups) => (await import('./storage')).replaceRememberedGroups(groups),
  readState: async <T>(key: string) => (await import('./storage')).readState<T>(key),
  writeState: async (key, value) => (await import('./storage')).writeState(key, value),
  request: (...args) => groupBackend.request(...args),
  subscribe: (...args) => groupBackend.subscribe(...args),
  close: () => groupBackend.close(),
};
export class SharedQueueSync {
  session: SharedSession | null = null;
  status: SharedStatus = 'personal';
  connection: SharedConnection = 'connecting';
  error = '';
  private running = false;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private retryDelay = 1000;
  private failure?: { session: SharedSession; retryable: boolean };
  private waitForSync = Promise.resolve();
  private finishSync?: () => void;
  private writes = Promise.resolve();
  private additions = new Map<string, QueueOperation>();
  private acknowledgements = new Map<string, Set<string>>();
  private forgottenSessions: SessionIdentity[] = [];
  private network = Promise.resolve();
  private identities: Record<string, RememberedGroup> = {};
  private forgottenIdentities = new Set<string>();
  private deleting = false;
  private active = false;
  private unsubscribe?: () => void;
  private subscriptionIdentity = '';
  private generation = 0;
  private activityVersion = 0;
  private snapshotStamp = 0;
  private replyStamp = new WeakMap<QueueSnapshot, number>();
  private deps: SharedQueueDependencies;
  private viewLinks = new WeakMap<SharedSession, Promise<string>>();
  private actionAdditions = new Map<string, OnlineActionIntent>();
  private actionAcknowledgements = new Map<string, Set<string>>();
  private pushAdditions = new Map<string, Set<string>>();
  private pushRemovals = new Map<string, Set<string>>();
  private pushSettings = new Map<string, { token: string | null }>();
  private pushConsentChanges = new Map<string, { id: string; enabled: boolean }>();
  private creating?: Promise<void>;
  private joining = false;
  private transitioning = false;
  constructor(
    private changed: (plan: PlannedBeer[] | null) => void,
    deps: Partial<SharedQueueDependencies> = {},
  ) {
    this.deps = { ...defaults, ...(deps.writeState ? { persistSession: undefined } : {}), ...deps };
  }
  setListener(listener: ((plan: PlannedBeer[] | null) => void) | null) {
    this.changed = listener || (() => {});
  }
  private viewSession(s: SharedSession) {
    return s.token.startsWith('view.') || s.snapshot.access === 'view';
  }
  removedFromGroup = false;
  get unavailable() {
    return !!this.session && this.session.baseUrl !== SHARED_BASE_URL;
  }
  get readonly() {
    return !!this.session && (this.unavailable || this.viewSession(this.session));
  }
  private assertEditable() {
    if (this.unavailable) throw new Error('Open a new invite to reconnect to this group.');
    if (this.deleting) throw new Error('Group data deletion is in progress. Try again.');
    if (this.readonly) throw new Error('This group is view-only.');
  }
  private assertGroupTransition() {
    if (this.deleting || this.transitioning || this.joining || this.creating)
      throw new Error('A group change is already in progress. Try again.');
  }
  private editableSession() {
    this.assertEditable();
    if (!this.session) throw new Error('Join a group first.');
    return this.session;
  }
  private sanitizeSession(s: SharedSession) {
    // Also scrub pre-update cached snapshots before they can be shown offline.
    if (s.snapshot.metadata)
      s.snapshot = {
        ...s.snapshot,
        metadata: {
          ...s.snapshot.metadata,
          routes: (s.snapshot.metadata.routes || []).filter(
            (route) => !hasGpsRouteEndpoint(route.plan),
          ),
        },
      };
    if (!s.token.startsWith('view.')) {
      const remote = s.snapshot.metadata?.myPushConsent;
      if (remote && remote.revision > (s.pushConsent?.revision ?? 0)) s.pushConsent = remote;
      if (s.pushConsent?.enabled === false) delete s.pushToken;
      if (s.pushToken && !s.pushTokens?.includes(s.pushToken))
        s.pushTokens = [...(s.pushTokens ?? []), s.pushToken];
      return;
    }
    delete s.pushToken;
    delete s.pushTokens;
    delete s.pushConsent;
    delete s.memberToken;
    delete s.adminToken;
    delete s.memberId;
    delete s.viewToken;
    delete s.pendingJoin;
    delete s.pendingCreate;
    delete s.rejectedOperationIds;
    s.memberName = 'View only';
    s.installationId = '';
    s.outbox = [];
    s.onlineActions = s.onlineActions?.filter(
      (intent) => intent.method === 'safety' && intent.input.action === 'report',
    );
    s.snapshot = { ...s.snapshot, access: 'view' };
  }
  private emit() {
    this.changed(
      this.session
        ? visibleItems(
            this.readonly
              ? this.session.snapshot
              : applyOperations(this.session.snapshot, this.session.outbox),
          )
        : null,
    );
  }
  private identityKey(s: Pick<SharedSession, 'baseUrl' | 'token'>) {
    return s.baseUrl + '#' + s.token;
  }
  private currentIdentities(records: Record<string, RememberedGroup> | null) {
    return Object.fromEntries(
      Object.entries(records || {}).filter(([key]) => key.startsWith(SHARED_BASE_URL + '#')),
    );
  }
  private remember(s: SharedSession) {
    this.sanitizeSession(s);
    if (this.viewSession(s)) {
      this.identities[this.identityKey(s)] = {
        storageGeneration: s.storageGeneration,
        memberName: 'View only',
        onlineActions: s.onlineActions,
        label: s.snapshot.metadata?.currentVenueName
          ? 'View-only · ' + s.snapshot.metadata.currentVenueName
          : 'View-only group',
      };
      return;
    }
    const members = s.snapshot.metadata?.members || [],
      memberName = members.find((m) => m.id === s.memberId)?.name || s.memberName || '';
    s.memberName = memberName;
    this.identities[this.identityKey(s)] = {
      memberToken: s.memberToken,
      pendingJoin: s.pendingJoin,
      pendingCreate: s.pendingCreate,
      adminToken: s.adminToken,
      memberId: s.memberId,
      memberName,
      pushToken: s.pushToken,
      pushTokens: s.pushTokens,
      pushConsent: s.pushConsent,
      onlineActions: s.onlineActions,
      notificationGroupId: s.snapshot.metadata?.notificationGroupId,
      ...(isViewToken(s.viewToken) ? { viewToken: s.viewToken } : {}),
      label: s.snapshot.metadata?.name || members.map((m) => m.name).join(' · ') || memberName,
      saved: s.snapshot.metadata?.saved,
    };
  }
  get savedGroups(): SavedGroup[] {
    const groups: SavedGroup[] = [];
    for (const [key, identity] of Object.entries(this.identities)) {
      const separator = key.lastIndexOf('#'),
        baseUrl = key.slice(0, separator),
        token = key.slice(separator + 1);
      try {
        const invite = inviteUrl(baseUrl, token);
        parseInvite(invite);
        groups.push({
          invite,
          saved: identity.saved,
          label: identity.label || identity.memberName || 'Shared queue',
          memberName: identity.memberName || 'Friend',
          current: !!this.session && this.identityKey(this.session) === key,
        });
      } catch {
        /* Ignore invalid old storage records. */
      }
    }
    return groups;
  }
  async clearAfterPersonDeletion() {
    this.setActive(false);
    await this.writes.catch(() => {});
    // Browser identities merge on write, so each one must be revoked explicitly.
    const stored =
      await this.deps.readState<Record<string, RememberedGroup>>('convexGroupIdentities');
    for (const [key, identity] of Object.entries({ ...stored, ...this.identities })) {
      const separator = key.lastIndexOf('#');
      this.forgottenSessions.push({
        baseUrl: key.slice(0, separator),
        token: key.slice(separator + 1),
        memberToken: identity.memberToken,
        storageGeneration: identity.storageGeneration,
      });
    }
    if (this.session) this.forgottenSessions.push(this.session);
    this.session = null;
    this.identities = {};
    this.forgottenIdentities.clear();
    this.status = 'personal';
    this.error = '';
    await this.save(null);
    await this.deps.writeState('convexSession', null);
    await this.deps.writeState('convexGroupIdentities', {});
    this.emit();
  }
  async shareOwnPaymentDetails() {
    const s = this.editableSession();
    if (!s.memberToken) throw Error('Prove group membership first.');
    await shareGroupPaymentDetails({ token: s.token, memberToken: s.memberToken });
    await this.sync();
  }
  async groupPrivacyProofs() {
    const stored = this.currentIdentities(
      await this.deps.readState<Record<string, RememberedGroup>>('convexGroupIdentities'),
    );
    const records = { ...stored, ...this.identities };
    if (this.session) records[this.identityKey(this.session)] = this.session;
    return Object.entries(records).flatMap(([key, identity]) => {
      // A pending join holds a one-time join token, not a member token.
      if (this.forgottenIdentities.has(key) || !identity.memberToken || identity.pendingJoin)
        return [];
      const token = key.slice((SHARED_BASE_URL + '#').length);
      if (!key.startsWith(SHARED_BASE_URL + '#') || isViewToken(token)) return [];
      return [{ token, memberToken: identity.memberToken }];
    });
  }
  async groupVaultProofs() {
    const proofs = await this.groupPrivacyProofs();
    const records = {
      ...this.currentIdentities(
        await this.deps.readState<Record<string, RememberedGroup>>('convexGroupIdentities'),
      ),
      ...this.identities,
    };
    if (this.session) records[this.identityKey(this.session)] = this.session;
    return proofs.map((proof) => ({
      ...proof,
      ...(records[SHARED_BASE_URL + '#' + proof.token]?.adminToken
        ? { adminToken: records[SHARED_BASE_URL + '#' + proof.token].adminToken }
        : {}),
    }));
  }
  async importGroupAccess(
    rows: {
      token: string;
      memberToken: string;
      adminToken?: string;
      memberId: string;
      memberName: string;
      groupKey: string;
    }[],
  ) {
    rows = chooseDeviceGroupAccess(rows, (token) =>
      this.session?.token === token
        ? this.session.memberId
        : this.identities[SHARED_BASE_URL + '#' + token]?.memberId,
    );
    // Validate the complete import before mutating any live credential.
    for (const row of rows) {
      const key = SHARED_BASE_URL + '#' + row.token;
      if (this.forgottenIdentities.has(key)) continue;
      if (
        (this.identities[key]?.memberId && this.identities[key].memberId !== row.memberId) ||
        (this.session &&
          this.identityKey(this.session) === key &&
          this.session.memberId &&
          this.session.memberId !== row.memberId)
      )
        throw Error(
          'This evening has two memberships. Review the profile merge before replacing access.',
        );
    }
    let changed = false;
    for (const row of rows) {
      const key = SHARED_BASE_URL + '#' + row.token,
        old = this.identities[key];
      if (this.forgottenIdentities.has(key)) continue;
      if (old?.memberId && old.memberId !== row.memberId)
        throw Error(
          'This evening has two memberships. Review the profile merge before replacing access.',
        );
      if (old?.memberToken === row.memberToken && old.adminToken === row.adminToken) continue;
      this.identities[key] = {
        ...old,
        memberToken: row.memberToken,
        adminToken: row.adminToken,
        memberId: row.memberId,
        memberName: row.memberName,
        label: old?.label || row.memberName,
        notificationGroupId: row.groupKey,
      };
      if (this.session && this.identityKey(this.session) === key) {
        if (this.session.memberId && this.session.memberId !== row.memberId)
          throw Error('Preserve this device’s pending group changes before switching membership.');
        this.session.memberToken = row.memberToken;
        this.session.adminToken = row.adminToken;
        this.session.memberId = row.memberId;
        this.session.memberName = row.memberName;
      }
      changed = true;
    }
    if (changed) {
      await this.save();
      this.connect();
      this.emit();
    }
  }
  async selectIdentityGroupAccess(row: IdentityGroupAccess) {
    if (this.pending)
      throw Error('Sync or review pending group changes before choosing another membership.');
    this.setActive(false);
    await this.waitForSync;
    await this.network.catch(() => {});
    await this.save();
    if (this.pending)
      throw Error('Pending group changes appeared. Review them before switching membership.');
    this.session = null;
    delete this.identities[SHARED_BASE_URL + '#' + row.token];
    await this.importGroupAccess([row]);
    await this.join(inviteUrl(SHARED_BASE_URL, row.token));
    this.setActive(true);
  }
  async resumeMergedGroupDraft(saved: SharedSession, row: IdentityGroupAccess) {
    if (
      saved.token !== row.token ||
      saved.memberId !== row.memberId ||
      saved.baseUrl !== SHARED_BASE_URL ||
      saved.outbox.some((op) => op.memberId && op.memberId !== row.memberId)
    )
      throw Error('Pending changes belong to another group membership.');
    if (this.pending) throw Error('Sync or review this device’s current group changes first.');
    this.setActive(false);
    await this.waitForSync;
    await this.network.catch(() => {});
    if (this.pending) throw Error('Pending group changes appeared. Review them first.');
    // Fetch with the retained membership's current capability. Its old snapshot,
    // removed role or expired admin secret never authorizes replay.
    const snapshot = (await this.request(
      SHARED_BASE_URL,
      'snapshot',
      row.token,
      undefined,
      row,
    )) as QueueSnapshot;
    if (snapshot.memberId !== row.memberId || snapshot.access === 'view')
      throw Error('This group membership no longer permits pending changes.');
    this.session = {
      ...saved,
      memberToken: row.memberToken,
      adminToken: row.adminToken,
      memberName: row.memberName,
      snapshot,
      pushToken: undefined,
    };
    await this.save();
    this.emit();
    this.setActive(true);
  }
  async restoreIdentitySession(session: SharedSession | null, groups: Record<string, unknown>) {
    this.setActive(false);
    await this.waitForSync;
    await this.network.catch(() => {});
    await this.writes;
    this.session = session;
    this.identities = groups as Record<string, RememberedGroup>;
    this.forgottenIdentities.clear();
    this.status = session ? 'offline' : 'personal';
    this.connection = 'connecting';
    await this.deps.writeState('convexSession', null);
    if (this.deps.replaceGroups) await this.deps.replaceGroups(groups);
    else await this.deps.writeState('convexGroupIdentities', groups);
    await this.save();
    this.emit();
    this.setActive(true);
  }
  private save(session = this.session) {
    if (session) this.remember(session);
    const state: SharedSession | null = session ? JSON.parse(JSON.stringify(session)) : null,
      identities = JSON.parse(JSON.stringify(this.identities));
    const write = this.writes.then(async () => {
      // Another browser tab may have saved a different group since this controller hydrated.
      const stored =
          await this.deps.readState<Record<string, RememberedGroup>>('convexGroupIdentities'),
        merged = Object.fromEntries(
          Object.entries({
            ...this.currentIdentities(stored),
            ...this.currentIdentities(identities),
          }).filter(([key]) => !this.forgottenIdentities.has(key)),
        );
      await this.deps.writeState('convexGroupIdentities', merged);
      this.identities = Object.fromEntries(
        Object.entries({ ...merged, ...this.identities }).filter(
          ([key]) => !this.forgottenIdentities.has(key),
        ),
      );
      const key = state && sessionIdentity(state);
      const accepted = key
        ? (this.acknowledgements.get(key) ?? new Set<string>())
        : new Set<string>();
      const actionsAccepted = key
        ? (this.actionAcknowledgements.get(key) ?? new Set<string>())
        : new Set<string>();
      const changes: SessionChanges = {
        added: state?.outbox.filter((op) => this.additions.has(op.id)) ?? [],
        accepted: [...accepted],
        forgotten: [...this.forgottenSessions],
        actionsAdded:
          state?.onlineActions?.filter((intent) => this.actionAdditions.has(intent.id)) ?? [],
        actionsAccepted: [...actionsAccepted],
        pushAdded: key ? [...(this.pushAdditions.get(key) ?? [])] : [],
        pushRemoved: key ? [...(this.pushRemovals.get(key) ?? [])] : [],
        pushSetting: key ? this.pushSettings.get(key) : undefined,
        pushConsent: key ? this.pushConsentChanges.get(key) : undefined,
      };
      // Native storage writes this captured snapshot directly. Apply cancellations
      // observed since capture before an older queued save can restore them.
      if (state) {
        // Queued native saves may have captured an older consent before a newer
        // opt-out became durable. Never let that snapshot restore old consent.
        if (
          session?.pushConsent &&
          session.pushConsent.revision > (state.pushConsent?.revision ?? 0)
        )
          state.pushConsent = session.pushConsent;
        if (changes.pushConsent && changes.pushConsent.id !== state.pushConsent?.id)
          state.pushConsent = {
            ...changes.pushConsent,
            revision:
              Math.max(
                state.pushConsent?.revision ?? 0,
                state.snapshot.metadata?.myPushConsent?.revision ?? 0,
              ) + 1,
          };
        if (state.pushConsent?.enabled === false) delete state.pushToken;
        state.pushTokens = state.pushTokens?.filter(
          (token) => !changes.pushRemoved?.includes(token),
        );
        state.outbox = state.outbox.filter((op) => !accepted.has(op.id));
        state.onlineActions = state.onlineActions?.filter(
          (intent) => !actionsAccepted.has(intent.id),
        );
      }
      const persisted = this.deps.persistSession
        ? await this.deps.persistSession(state, changes)
        : (await this.deps.writeState('convexSession', state), state);
      if (key) {
        for (const token of changes.pushAdded ?? []) this.pushAdditions.get(key)?.delete(token);
        for (const token of changes.pushRemoved ?? []) this.pushRemovals.get(key)?.delete(token);
        if (this.pushSettings.get(key) === changes.pushSetting) this.pushSettings.delete(key);
        if (this.pushConsentChanges.get(key) === changes.pushConsent)
          this.pushConsentChanges.delete(key);
      }
      for (const op of changes.added) this.additions.delete(op.id);
      for (const intent of changes.actionsAdded ?? []) this.actionAdditions.delete(intent.id);
      for (const id of changes.actionsAccepted ?? []) actionsAccepted.delete(id);
      for (const id of changes.accepted) accepted.delete(id);
      this.forgottenSessions = this.forgottenSessions.filter(
        (identity) => !changes.forgotten.includes(identity),
      );
      if (session && this.session === session && persisted) {
        const captured = new Set(state!.outbox.map((op) => op.id));
        const pending = this.acknowledgements.get(sessionIdentity(session));
        const late = session.outbox.filter((op) => !captured.has(op.id));
        session.outbox = [
          ...new Map(
            [...persisted.outbox, ...late]
              .filter((op) => !pending?.has(op.id))
              .map((op) => [op.id, op]),
          ).values(),
        ];
        const capturedActions = new Set(state!.onlineActions?.map((intent) => intent.id));
        const pendingActions = this.actionAcknowledgements.get(sessionIdentity(session));
        session.onlineActions = [
          ...new Map(
            [
              ...(persisted.onlineActions ?? []),
              ...(session.onlineActions ?? []).filter((intent) => !capturedActions.has(intent.id)),
            ]
              .filter((intent) => !pendingActions?.has(intent.id))
              .map((intent) => [intent.id, intent]),
          ).values(),
        ];
        const liveConsent = session.pushConsent;
        session.pushConsent =
          liveConsent && liveConsent.revision > (persisted.pushConsent?.revision ?? 0)
            ? liveConsent
            : persisted.pushConsent;
        const pendingConsent = this.pushConsentChanges.get(sessionIdentity(session));
        if (pendingConsent && pendingConsent.id !== session.pushConsent?.id)
          session.pushConsent = {
            ...pendingConsent,
            revision: (session.pushConsent?.revision ?? 0) + 1,
          };
        const capturedPush = new Set(state!.pushTokens),
          pendingPush = this.pushRemovals.get(sessionIdentity(session));
        session.pushTokens = [
          ...new Set([
            ...(persisted.pushTokens ?? []),
            ...(session.pushTokens ?? []).filter((token) => !capturedPush.has(token)),
          ]),
        ].filter((token) => !pendingPush?.has(token));
        const pendingSetting = this.pushSettings.get(sessionIdentity(session));
        session.pushToken =
          session.pushConsent?.enabled === false
            ? undefined
            : pendingSetting
              ? (pendingSetting.token ?? undefined)
              : persisted.pushToken;
        const remaining = new Set(session.outbox.map((op) => op.id));
        session.rejectedOperationIds = [
          ...new Set([
            ...(persisted.rejectedOperationIds ?? []),
            ...(session.rejectedOperationIds ?? []),
          ]),
        ].filter((id) => remaining.has(id));
        if (persisted.snapshot.revision > session.snapshot.revision)
          this.apply(session, persisted.snapshot, true);
        this.emit();
      }
      return persisted;
    });
    this.writes = write.then(
      () => {},
      () => {},
    );
    return write;
  }
  private async restoreActive() {
    try {
      return await this.save();
    } catch (error) {
      if (error instanceof DeletedSessionError) return this.save(null);
      throw error;
    }
  }
  private savedIdentity(session: SharedSession, records: Record<string, RememberedGroup> | null) {
    const saved = records?.[this.identityKey(session)];
    return (
      !!saved &&
      saved.memberToken === session.memberToken &&
      saved.storageGeneration === session.storageGeneration
    );
  }
  /** An admin removal cannot be retried: return to the personal plan and say so once. */
  private async endRemovedSession(s: SharedSession) {
    const key = this.identityKey(s);
    this.forgottenSessions.push(s);
    this.forgottenIdentities.add(key);
    delete this.identities[key];
    this.removedFromGroup = true;
    await this.activate(null, s, { revokedPrevious: true }).catch(() => {});
  }
  private async revokedIdentity(
    session: SharedSession,
    records: Record<string, RememberedGroup> | null,
  ) {
    if (this.savedIdentity(session, records)) return false;
    try {
      await this.save(session);
      return false;
    } catch (error) {
      if (error instanceof DeletedSessionError) return true;
      throw error;
    }
  }
  private async activate(
    candidate: SharedSession | null,
    previous: SharedSession | null,
    options: {
      canActivate?: () => boolean;
      rollback?: (attempted: boolean) => Promise<void>;
      revokedPrevious?: boolean;
    } = {},
  ) {
    if (this.transitioning || this.deleting)
      throw new Error('A group change is already in progress. Try again.');
    const state = { status: this.status, error: this.error },
      key = candidate && this.identityKey(candidate),
      forgotten = !!key && this.forgottenIdentities.has(key),
      identity = key ? this.identities[key] : undefined;
    let attempted = false,
      committed = false;
    const check = () => {
      if (
        this.deleting ||
        this.session !== previous ||
        options.canActivate?.() === false ||
        (key && this.forgottenIdentities.has(key))
      )
        throw new Error('Active plan changed. Open the invite again.');
      if (!options.revokedPrevious && previous?.outbox.length)
        throw new Error('Sync your pending changes before changing groups.');
    };
    this.transitioning = true;
    if (key) this.forgottenIdentities.delete(key);
    this.stopLive();
    this.abortRequests();
    try {
      await this.waitForSync;
      await this.network;
      check();
      if (previous && !this.viewSession(previous) && !options.revokedPrevious)
        await this.save(previous);
      check();
      attempted = true;
      let persisted = await this.save(candidate);
      committed = true;
      if (candidate && key) {
        const latest =
          await this.deps.readState<Record<string, RememberedGroup>>('convexGroupIdentities');
        if (!this.savedIdentity(candidate, latest)) {
          try {
            persisted = await this.save(candidate);
          } catch (error) {
            if (error instanceof DeletedSessionError) {
              if (latest?.[key]) this.identities[key] = latest[key];
              else {
                delete this.identities[key];
                this.forgottenIdentities.add(key);
              }
            }
            throw error;
          }
        }
      }
      check();
      if (candidate) {
        if (!persisted) throw new Error('Could not save this group on this device');
        Object.assign(candidate, persisted);
        this.sanitizeSession(candidate);
        if (candidate.memberId) delete candidate.pendingCreate;
      }
      if (options.revokedPrevious && previous) {
        for (const operation of previous.outbox) this.additions.delete(operation.id);
        this.acknowledgements.delete(sessionIdentity(previous));
        previous.outbox = [];
      }
      // The controller and its rendered plan change together only after commit.
      this.session = candidate;
      this.status = candidate
        ? candidate.outbox.length
          ? this.active
            ? 'syncing'
            : 'offline'
          : 'synced'
        : 'personal';
      this.connection = 'connecting';
      this.error = '';
      this.failure = undefined;
      this.retryDelay = 1000;
      this.emit();
      if (candidate && persisted?.pendingCreate) await this.save(candidate).catch(() => {});
    } catch (error) {
      let failure = error;
      try {
        await options.rollback?.(attempted);
      } catch (cleanupError) {
        failure = cleanupError;
      }
      if (attempted) {
        try {
          await this.restoreActive();
        } catch (restoreError) {
          failure = restoreError;
        }
      }
      if (!committed && key) {
        if (identity) this.identities[key] = identity;
        else delete this.identities[key];
        if (forgotten) this.forgottenIdentities.add(key);
      }
      if (this.session === previous && !previous?.outbox.length) Object.assign(this, state);
      this.emit();
      throw failure;
    } finally {
      this.transitioning = false;
      if (!options.revokedPrevious || this.session !== previous) {
        this.connect();
        if (this.pending) void this.sync(true);
      }
    }
  }
  private async request(
    base: string,
    method: GroupMethod,
    token?: string,
    body?: unknown,
    identity?: GroupIdentity,
    options?: { review?: boolean },
    evening?: { eveningRevision: number; participationRevision: number },
  ) {
    if (base !== SHARED_BASE_URL) throw new Error('Use a gaute.beer group.');
    const viewerReport =
      method === 'safety' &&
      !!body &&
      typeof body === 'object' &&
      'action' in body &&
      body.action === 'report';
    if (token?.startsWith('view.') && body !== undefined && !viewerReport)
      throw new Error('This group is view-only.');
    const credentials = token
      ? {
          token,
          ...(isViewToken(token) ? {} : (evening ?? {})),
          ...(!isViewToken(token) &&
          identity?.memberToken &&
          !(identity.pendingJoin && method === 'member')
            ? { memberToken: identity.memberToken }
            : {}),
          ...(!isViewToken(token) && identity?.adminToken
            ? { adminToken: identity.adminToken }
            : {}),
        }
      : undefined;
    return this.deps.request(method, credentials, body, options);
  }
  private api(s: SharedSession, path: GroupMethod, body?: unknown, options?: { review?: boolean }) {
    const version = this.activityVersion;
    const evening = {
      eveningRevision: s.snapshot.metadata?.eveningRevision ?? 1,
      participationRevision: s.snapshot.metadata?.participationRevision ?? 1,
    };
    const task = this.network.then(async () => {
      if (this.deleting) throw new Error('Group data deletion is in progress. Try again.');
      if (version !== this.activityVersion) throw new Error('Connection paused');
      const stamp = this.snapshotStamp,
        result = await this.request(s.baseUrl, path, s.token, body, s, options, evening);
      const snapshot = result.snapshot || result;
      if (snapshot && typeof snapshot === 'object') this.replyStamp.set(snapshot, stamp);
      return result;
    });
    this.network = task.then(
      () => {},
      () => {},
    );
    return task;
  }
  private apply(s: SharedSession, snapshot: QueueSnapshot, live = false) {
    if (
      this.session !== s ||
      !snapshot ||
      !Number.isSafeInteger(snapshot.revision) ||
      !Array.isArray(snapshot.items)
    )
      return;
    if (snapshot.revision < s.snapshot.revision) return;
    // An equal-revision mutation response can have an older member projection than a live message.
    if (
      !live &&
      snapshot.revision === s.snapshot.revision &&
      this.replyStamp.get(snapshot) !== this.snapshotStamp
    )
      return;
    if (snapshot.acceptedOperationIds?.length) {
      this.acknowledge(s, snapshot.acceptedOperationIds);
      const accepted = new Set(snapshot.acceptedOperationIds);
      s.outbox = s.outbox.filter((op) => !accepted.has(op.id));
    }
    if (snapshot.memberId) s.memberId = snapshot.memberId;
    s.snapshot = snapshot;
    this.sanitizeSession(s);
    this.snapshotStamp++;
    this.emit();
  }
  private acknowledge(session: SharedSession, ids: string[]) {
    const key = sessionIdentity(session);
    const accepted = this.acknowledgements.get(key) ?? new Set<string>();
    for (const id of ids) accepted.add(id);
    this.acknowledgements.set(key, accepted);
  }
  async hydrate(): Promise<void> {
    const [savedSession, savedIdentities] = await Promise.all([
      this.deps.readState<SharedSession>('convexSession'),
      this.deps.readState<Record<string, RememberedGroup>>('convexGroupIdentities'),
    ]);
    const relocated = relocatePreviewGroups(savedSession, savedIdentities, {
      preview: process.env.EXPO_PUBLIC_PREVIEW === '1',
      current: SHARED_BASE_URL,
      previous: process.env.EXPO_PUBLIC_PREVIEW_PREVIOUS_ORIGINS,
    });
    const session = relocated.session,
      identities = relocated.records;
    this.identities = this.currentIdentities(identities);
    this.session = session;
    if (session) {
      Object.assign(
        session,
        Object.fromEntries(
          Object.entries(this.identities[this.identityKey(session)] || {}).filter(
            ([key]) => session[key as keyof SharedSession] === undefined,
          ),
        ),
      );
      this.sanitizeSession(session);
      if (session.memberId) delete session.pendingCreate;
      await this.save();
      this.status = 'offline';
      this.connection = 'connecting';
      if (this.unavailable) this.error = 'Open a new invite to reconnect to this group.';
      this.emit();
      this.connect();
    } else if (identities) await this.save();
  }
  async identity() {
    let id = await this.deps.readState<string>('installationId');
    if (!id) {
      id = 'install-' + unique();
      await this.deps.writeState('installationId', id);
    }
    return id;
  }
  /** Foreground subscriptions use Convex's reconnect and connection-state handling. */
  setActive(active: boolean) {
    if (this.active === active) return;
    this.active = active;
    if (active) {
      // A new foreground activation opens a new socket; that is an attempt,
      // not an outage, even when the previous activation was connected.
      this.connection = 'connecting';
      this.connect();
    } else {
      this.stopLive();
      this.abortRequests();
    }
  }
  /**
   * The device lost its network, so the live connection was paused. Report
   * that instead of the last synced state; reconnecting starts a new attempt.
   */
  markOffline() {
    if (!this.session || this.active || this.status === 'personal') return;
    this.status = 'offline';
    if (this.connection === 'connected') this.connection = 'disconnected';
    this.emit();
  }
  private abortRequests() {
    this.activityVersion++;
    this.deps.close();
  }
  recover() {
    if (this.active) {
      this.stopLive();
      this.connect();
    }
  }
  private clearRetry() {
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
  }
  private retry(session: SharedSession) {
    if (
      this.retryTimer ||
      !this.active ||
      this.deleting ||
      this.transitioning ||
      this.session !== session ||
      this.failure?.session !== session ||
      !this.failure.retryable
    )
      return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      // Snapshot failures need recovery too: HTTP can fail while the socket
      // stays open, even when there are no edits waiting to be sent.
      if (
        this.active &&
        !this.deleting &&
        !this.transitioning &&
        this.session === session &&
        this.failure?.session === session &&
        this.failure.retryable
      )
        void this.sync(true);
    }, this.retryDelay);
    this.retryDelay = Math.min(this.retryDelay * 2, 30000);
  }
  private stopLive() {
    this.clearRetry();
    this.generation++;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.subscriptionIdentity = '';
  }
  private connect(): void {
    const s = this.session;
    if (!this.active || this.deleting || this.transitioning || !s || s.baseUrl !== SHARED_BASE_URL)
      return;
    const identity = this.identityKey(s) + '#' + (s.memberToken || '');
    if (this.unsubscribe && this.subscriptionIdentity === identity) return;
    this.stopLive();
    this.subscriptionIdentity = identity;
    const generation = this.generation;
    const current = () => this.active && this.session === s && this.generation === generation;
    this.unsubscribe = this.deps.subscribe(
      {
        token: s.token,
        ...(!this.viewSession(s) && s.memberToken ? { memberToken: s.memberToken } : {}),
      },
      (snapshot) => {
        if (!current()) return;
        this.apply(s, snapshot, true);
        this.connection = 'connected';
        if (!s.outbox.length) {
          this.clearRetry();
          this.failure = undefined;
          this.retryDelay = 1000;
          this.status = 'synced';
          this.error = '';
        } else this.status = this.running || !this.error ? 'syncing' : 'offline';
        this.emit();
        void this.save()
          .then(() => {
            if (current() && s.outbox.length && !this.running && !this.retryTimer)
              void this.sync(true);
          })
          .catch(() => {
            if (current()) {
              this.status = 'offline';
              this.error = 'Could not save this group on this device';
              this.emit();
            }
          });
      },
      (connected) => {
        if (!current()) return;
        if (connected) {
          this.connection = 'connected';
          void this.sync(true);
        } else {
          // Before the first connection, the socket is still opening.
          if (this.connection === 'connected') this.connection = 'disconnected';
          this.status = 'offline';
          this.emit();
        }
      },
      (error) => {
        if (!current()) return;
        if (error.message === 'This group membership is unavailable.') {
          void this.endRemovedSession(s);
          return;
        }
        this.status = 'offline';
        this.error = error.message;
        this.emit();
      },
    );
    void this.sync(true);
  }
  async create(plan: PlannedBeer[], name = '', canActivate?: () => boolean) {
    if (this.creating) return this.creating;
    this.removedFromGroup = false;
    this.assertGroupTransition();
    this.assertEditable();
    if (this.session) throw new Error('Leave the existing shared queue before creating another.');
    const task = this.createGroup(plan, name, canActivate);
    this.creating = task;
    try {
      await task;
    } finally {
      if (this.creating === task) this.creating = undefined;
    }
  }
  private async createGroup(plan: PlannedBeer[], name: string, canActivate?: () => boolean) {
    if (!name.trim()) throw new Error('Enter your name.');
    if (plan.length > 300) throw new Error('A shared queue can contain up to 300 beers.');
    await this.save();
    const installationId = await this.identity();
    const pending = Object.entries(this.identities).find(([, identity]) => identity.pendingCreate);
    let preparation: Pick<Required<Credentials>, 'token' | 'adminToken' | 'memberToken'>;
    if (pending) {
      preparation = {
        token: pending[0].slice(pending[0].lastIndexOf('#') + 1),
        adminToken: pending[1].adminToken!,
        memberToken: pending[1].memberToken!,
      };
    } else {
      preparation = await this.request(SHARED_BASE_URL, 'prepareCreate');
      if (
        ![preparation?.token, preparation?.adminToken, preparation?.memberToken].every(
          (token) => typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token),
        )
      )
        throw new Error('Could not prepare group access. Try again.');
    }
    const key = this.identityKey({ baseUrl: SHARED_BASE_URL, token: preparation.token });
    const identity: RememberedGroup = {
      adminToken: preparation.adminToken,
      memberToken: preparation.memberToken,
      memberName: name.trim(),
      pendingCreate: true,
    };
    this.identities[key] = identity;
    await this.save();
    let result: Required<Credentials> & { memberId: string; snapshot?: QueueSnapshot };
    try {
      result = await this.request(SHARED_BASE_URL, 'create', undefined, {
        name: name.trim(),
        preparation,
      });
    } catch (error) {
      if (error instanceof GroupRequestError && error.status === 409) {
        this.forgottenSessions.push({ baseUrl: SHARED_BASE_URL, ...preparation });
        this.forgottenIdentities.add(key);
        delete this.identities[key];
        await this.save();
      }
      throw error;
    }
    if (this.session) throw new Error('Active plan changed. Open the invite again.');
    const s: SharedSession = {
      token: result.token,
      baseUrl: SHARED_BASE_URL,
      installationId,
      outbox: [],
      snapshot: result.snapshot || { revision: 0, items: [] },
      memberToken: result.memberToken,
      adminToken: result.adminToken,
      memberId: result.memberId,
      memberName: name.trim(),
      pendingCreate: true,
    };
    for (const [rank, item] of plan.entries())
      s.outbox.push({
        id: s.installationId + '-' + unique(),
        ...groupOperationPrivacy(),
        type: 'add',
        itemId: item.id,
        item: {
          ...item,
          beerCounts: item.beerCounts
            ? { [s.memberId!]: item.beerCounts.personal || 0 }
            : undefined,
          rank,
        },
      });
    for (const op of s.outbox) this.additions.set(op.id, op);
    const initial = new Set(s.outbox.map((op) => op.id));
    try {
      await this.activate(s, null, {
        canActivate,
        rollback: async (attempted) => {
          if (attempted) {
            this.discardOperations(s, initial);
            if (!this.forgottenIdentities.has(key)) await this.save(s);
          } else for (const id of initial) this.additions.delete(id);
        },
      });
    } catch (error) {
      if (!this.forgottenIdentities.has(key)) this.identities[key] = identity;
      for (const id of initial) this.additions.delete(id);
      throw error;
    }
    await this.sync();
  }
  async join(invite: string, name?: string, canActivate?: () => boolean) {
    this.assertGroupTransition();
    this.removedFromGroup = false;
    this.joining = true;
    try {
      await this.joinGroup(invite, name, canActivate);
    } finally {
      this.joining = false;
    }
  }
  private async joinGroup(invite: string, name?: string, canActivate?: () => boolean) {
    const { token, baseUrl } = parseInvite(invite);
    const previousSession = this.session,
      latest = await this.deps.readState<Record<string, RememberedGroup>>('convexGroupIdentities'),
      revokedPrevious = !!previousSession && (await this.revokedIdentity(previousSession, latest));
    if (this.session !== previousSession)
      throw new Error('Active plan changed. Open the invite again.');
    this.identities = this.currentIdentities(latest);
    if (
      previousSession?.token === token &&
      previousSession.baseUrl === baseUrl &&
      !revokedPrevious
    ) {
      if (!this.viewSession(previousSession)) {
        if (name?.trim() && name.trim() !== previousSession.memberName)
          await this.renameMember(name);
      }
      return;
    }
    // Revoked snapshots and operations cannot be saved or replayed by an explicit reopen.
    if (!this.readonly && !revokedPrevious) await this.save();
    if (this.pending && !revokedPrevious)
      throw new Error('Sync your pending changes before joining another queue.');
    const viewer = isViewToken(token),
      identity = this.identities[this.identityKey({ baseUrl, token })],
      s: SharedSession = {
        token,
        baseUrl,
        installationId: viewer ? '' : await this.identity(),
        outbox: [],
        snapshot: { revision: 0, items: [], ...(viewer ? { access: 'view' } : {}) },
        ...(viewer
          ? {
              storageGeneration: identity?.storageGeneration ?? unique(),
              onlineActions: identity?.onlineActions,
            }
          : identity),
      };
    const memberName = name?.trim() || s.memberName || '';
    if (viewer) {
      s.snapshot = (await this.api(s, 'snapshot')) as QueueSnapshot;
      this.sanitizeSession(s);
    } else if (s.pendingCreate) {
      const created = await this.request(baseUrl, 'create', undefined, {
        name: memberName,
        preparation: { token, memberToken: s.memberToken, adminToken: s.adminToken },
      });
      Object.assign(s, {
        memberToken: created.memberToken,
        adminToken: created.adminToken,
        memberId: created.memberId,
        memberName,
        snapshot: created.snapshot,
      });
    } else if (s.memberToken && !s.pendingJoin && (!name?.trim() || name.trim() === s.memberName)) {
      s.snapshot = (await this.api(s, 'snapshot')) as QueueSnapshot;
    } else {
      if (!s.memberToken) {
        const prepared = (await this.api(s, 'prepareJoin')) as { joinToken: string };
        if (typeof prepared.joinToken !== 'string' || !prepared.joinToken.startsWith('join.'))
          throw new Error('Could not prepare group access. Try again.');
        s.memberToken = prepared.joinToken;
        s.pendingJoin = true;
        const key = this.identityKey(s);
        this.forgottenIdentities.delete(key);
        this.identities[key] = {
          memberToken: s.memberToken,
          pendingJoin: true,
          memberName,
        };
        // A committed join must remain recoverable if its HTTP response is lost.
        await this.save(revokedPrevious ? null : this.session);
      }
      let member: MemberResponse;
      try {
        member = (await this.api(s, 'member', {
          name: memberName,
          ...(s.pendingJoin ? { joinToken: s.memberToken } : {}),
        })) as MemberResponse;
      } catch (error) {
        if (s.pendingJoin && error instanceof GroupRequestError && error.status === 409) {
          const key = this.identityKey(s);
          this.forgottenSessions.push(s);
          this.forgottenIdentities.add(key);
          delete this.identities[key];
          await this.save(revokedPrevious ? null : this.session);
        }
        throw error;
      }
      Object.assign(s, {
        memberToken: member.memberToken,
        memberId: member.memberId,
        memberName,
        snapshot: member.snapshot,
      });
      delete s.pendingJoin;
    }
    if (s.snapshot.memberId) s.memberId = s.snapshot.memberId;
    if (this.session !== previousSession)
      throw new Error('Active plan changed. Open the invite again.');
    if (this.pending && !revokedPrevious)
      throw new Error('Sync your pending changes before joining another queue.');
    await this.activate(s, previousSession, { canActivate, revokedPrevious });
  }
  async leave() {
    this.assertGroupTransition();
    const previous = this.session,
      latest = await this.deps.readState<Record<string, RememberedGroup>>('convexGroupIdentities'),
      revokedPrevious = !!previous && (await this.revokedIdentity(previous, latest));
    if (this.session !== previous) throw new Error('Active plan changed. Open the invite again.');
    if (!revokedPrevious) {
      await this.save();
      if (this.pending) throw new Error('Sync your pending changes before leaving this queue.');
      if (
        !this.unavailable &&
        (this.session?.pushToken ||
          this.session?.pushConsent?.enabled ||
          this.pendingPushRegistration)
      )
        await this.disablePush();
    }
    await this.activate(null, previous, { revokedPrevious });
  }
  async deleteGroupIdentity(invite: string) {
    this.assertGroupTransition();
    this.deleting = true;
    this.clearRetry();
    this.stopLive();
    try {
      await this.eraseGroupIdentity(invite);
    } finally {
      this.finishDeletion();
    }
  }
  private finishDeletion() {
    this.deleting = false;
    if (this.session) {
      this.connect();
      if (this.pending) void this.sync(true);
    }
  }
  private async eraseGroupIdentity(invite: string) {
    const { token, baseUrl } = parseInvite(invite),
      key = this.identityKey({ token, baseUrl });
    const current = this.session && this.identityKey(this.session) === key ? this.session : null;
    const identity = current || this.identities[key];
    if (!identity) {
      await this.save();
      return;
    }
    await this.waitForSync;
    await this.network;
    if (!isViewToken(token) && identity.memberToken) {
      for (;;) {
        const result = await this.request(baseUrl, 'deleteMembership', token, undefined, identity);
        if (result?.deleted === true) break;
        if (result?.deleted !== false || result?.pending !== true)
          throw new Error('Deletion could not finish. Please try again.');
      }
    }
    this.forgottenSessions.push({
      baseUrl,
      token,
      memberToken: identity.memberToken,
      storageGeneration: identity.storageGeneration,
    });
    this.forgottenIdentities.add(key);
    delete this.identities[key];
    await this.save(current ? null : this.session);
    if (current) {
      this.abortRequests();
      this.session = null;
      this.status = 'personal';
      this.error = '';
    }
    this.emit();
  }
  async deleteAllMemberships(afterErase?: () => Promise<void>) {
    this.assertGroupTransition();
    this.deleting = true;
    this.clearRetry();
    this.stopLive();
    try {
      const stored =
        await this.deps.readState<Record<string, RememberedGroup>>('convexGroupIdentities');
      this.identities = { ...this.identities, ...this.currentIdentities(stored) };
      if (this.session) this.remember(this.session);
      for (const group of this.savedGroups) await this.eraseGroupIdentity(group.invite);
      await afterErase?.();
    } finally {
      this.finishDeletion();
    }
  }
  async flushForRestart() {
    await this.save();
  }
  async reportContent(report: ContentReport): Promise<string> {
    const s = this.session;
    if (!s) throw new Error('Open a group first.');
    const { result } = await this.onlineAction(s, 'safety', canonicalActionInput(report), {
      action: 'report',
      ...report,
    });
    if (typeof result?.reportId !== 'string')
      throw new Error('Could not send the report. Try again.');
    return result.reportId as string;
  }
  async memberSafety(action: 'block' | 'unblock' | 'remove-member', memberId: string) {
    await this.groupAction('safety', { action, memberId });
  }
  get shareUrl() {
    const s = this.session;
    return s &&
      !this.unavailable &&
      isInviteToken(s.token) &&
      (!this.readonly || isViewToken(s.token))
      ? inviteUrl(s.baseUrl, s.token)
      : '';
  }
  get viewShareUrl() {
    const s = this.session;
    if (!s || this.unavailable) return '';
    const token = this.readonly ? s.token : s.viewToken;
    return isViewToken(token) ? inviteUrl(s.baseUrl, token) : '';
  }
  async createViewLink(): Promise<string> {
    const s = this.editableSession();
    if (isViewToken(s.viewToken)) return inviteUrl(s.baseUrl, s.viewToken);
    const existing = this.viewLinks.get(s);
    if (existing) return existing;
    const task = (async () => {
      const result = (await this.api(s, 'viewShare', {})) as { viewToken?: string };
      if (!isViewToken(result.viewToken)) throw new Error('The view link could not be created.');
      if (this.session !== s) throw new Error('The active group changed. Open it again to share.');
      s.viewToken = result.viewToken;
      await this.save();
      this.emit();
      return inviteUrl(s.baseUrl, result.viewToken);
    })();
    this.viewLinks.set(s, task);
    try {
      return await task;
    } finally {
      if (this.viewLinks.get(s) === task) this.viewLinks.delete(s);
    }
  }
  async setCurrentBar(venueId: string | null) {
    const s = this.editableSession(),
      input = { scope: 'group', venueId };
    await this.onlineAction(s, 'presence', canonicalActionInput(input), {
      ...input,
      expectedState: presenceActionState(s.snapshot, s.memberId, input),
    });
  }
  async journey(action: 'travel' | 'arrive' | 'cancel', venueId?: string, etaMinutes = 15) {
    const input = { scope: 'journey', action, venueId, etaMinutes };
    const s = this.editableSession();
    await this.onlineAction(s, 'presence', canonicalActionInput(input), {
      ...input,
      expectedState: presenceActionState(s.snapshot, s.memberId, input),
    });
  }
  async comeHere() {
    const s = this.editableSession();
    await this.onlineAction(s, 'comeHere', 'come-here', {
      expectedState: invitationActionState(s.snapshot, s.memberId),
    });
  }
  async readNotifications(revision: number) {
    await this.groupAction('notifications', { action: 'read', revision });
  }
  get pendingPushRegistration() {
    const s = this.session;
    if (!s) return false;
    const desired = s.pushConsent,
      observed = s.snapshot.metadata?.myPushConsent;
    return (
      !!s.pushTokens?.some((token) => token !== s.pushToken) ||
      (!!desired &&
        (desired.id !== observed?.id ||
          desired.revision !== observed?.revision ||
          desired.enabled !== observed?.enabled))
    );
  }
  async enablePush(pushToken: string, language: string, expectedConsentId?: string | null) {
    const s = this.editableSession(),
      key = sessionIdentity(s);
    if (expectedConsentId !== undefined) {
      await this.save(s);
      if (
        this.session !== s ||
        s.pushConsent?.enabled === false ||
        (s.pushConsent?.id ?? null) !== expectedConsentId
      )
        return;
    }
    if (expectedConsentId === undefined || !s.pushConsent)
      this.pushConsentChanges.set(key, { id: 'push-' + unique(), enabled: true });
    const intendedConsentId = this.pushConsentChanges.get(key)?.id ?? s.pushConsent?.id;
    // Preserve revocation authority before any subscribe can commit remotely.
    const known = new Set([
      ...(s.pushTokens ?? []),
      ...(s.pushToken ? [s.pushToken] : []),
      pushToken,
    ]);
    if (known.size > 20) throw new Error('Disable push alerts before registering more devices.');
    s.pushTokens = [...known];
    const added = this.pushAdditions.get(key) ?? new Set<string>();
    added.add(pushToken);
    this.pushAdditions.set(key, added);
    await this.save(s);
    if (this.session !== s) throw new Error('Active plan changed. Open the invite again.');
    if (s.pushConsent?.id !== intendedConsentId || !s.pushConsent?.enabled) return;
    const consent = s.pushConsent!;
    try {
      await this.groupAction('notifications', {
        action: 'subscribe',
        pushToken,
        language,
        consentId: consent.id,
        consentRevision: consent.revision,
        consentEnabled: true,
      });
    } catch (error) {
      if (error instanceof GroupRequestError && error.status === 409 && this.session === s) {
        try {
          const fresh = await this.api(s, 'snapshot');
          if (this.session === s) {
            this.apply(s, fresh);
            await this.save(s);
          }
        } catch {
          /* Preserve the actionable consent conflict if refreshing fails. */
        }
      }
      throw error;
    }
    if (this.session !== s || s.pushConsent?.id !== consent.id || !s.pushConsent.enabled) return;
    const obsolete = s.pushTokens?.filter((token) => token !== pushToken) ?? [];
    for (const token of obsolete) {
      await this.groupAction('notifications', {
        action: 'unsubscribe',
        pushToken: token,
        consentId: consent.id,
        consentRevision: consent.revision,
        consentEnabled: true,
      });
      if (this.session !== s || s.pushConsent?.id !== consent.id || !s.pushConsent.enabled) return;
    }
    const removed = this.pushRemovals.get(key) ?? new Set<string>();
    for (const token of obsolete) removed.add(token);
    this.pushRemovals.set(key, removed);
    s.pushTokens = s.pushTokens?.filter((token) => !removed.has(token));
    s.pushToken = pushToken;
    this.pushSettings.set(key, { token: pushToken });
    await this.save(s);
    this.emit();
  }
  async disablePush() {
    const s = this.editableSession(),
      key = sessionIdentity(s);
    // Persist the opt-out before a revocation can commit, and adopt any token
    // authority saved by another tab. An uncertain revocation must never cause
    // the observer to subscribe again after a restart.
    delete s.pushToken;
    this.pushSettings.set(key, { token: null });
    if ((this.pushConsentChanges.get(key)?.enabled ?? s.pushConsent?.enabled) !== false)
      this.pushConsentChanges.set(key, { id: 'push-' + unique(), enabled: false });
    const intendedConsentId = this.pushConsentChanges.get(key)?.id ?? s.pushConsent?.id;
    await this.save(s);
    if (this.session !== s) return;
    if (s.pushConsent?.id !== intendedConsentId || s.pushConsent?.enabled !== false) return;
    const tokens = new Set(s.pushTokens ?? []),
      consent = s.pushConsent!;
    // Even without a known token, publish the opt-out ordering before an old subscribe can commit.
    if (!tokens.size) {
      await this.groupAction('notifications', {
        action: 'consent',
        consentId: consent.id,
        consentRevision: consent.revision,
        consentEnabled: false,
      });
      return;
    }
    for (const pushToken of tokens) {
      await this.groupAction('notifications', {
        action: 'unsubscribe',
        pushToken,
        consentId: consent.id,
        consentRevision: consent.revision,
        consentEnabled: false,
      });
      if (this.session !== s || s.pushConsent?.id !== consent.id || s.pushConsent.enabled) return;
    }
    const removed = this.pushRemovals.get(key) ?? new Set<string>();
    for (const token of tokens) removed.add(token);
    this.pushRemovals.set(key, removed);
    s.pushTokens = s.pushTokens?.filter((token) => !removed.has(token));
    delete s.pushToken;
    this.pushSettings.set(key, { token: null });
    try {
      await this.save(s);
    } catch (error) {
      s.pushTokens = [...new Set([...(s.pushTokens ?? []), ...tokens])];
      for (const token of tokens) removed.delete(token);
      throw error;
    }
    this.emit();
  }
  async openNotificationGroup(groupId: string, canActivate?: () => boolean) {
    if (this.session?.snapshot.metadata?.notificationGroupId === groupId) return;
    if (this.pending) throw new Error('Sync your pending changes before opening another group.');
    const found = Object.entries(this.identities).find(
      ([, identity]) => identity.notificationGroupId === groupId,
    );
    if (!found)
      throw new Error('Open this group from your saved groups to view its notifications.');
    const [key] = found,
      separator = key.lastIndexOf('#');
    await this.join(
      inviteUrl(key.slice(0, separator), key.slice(separator + 1)),
      undefined,
      canActivate,
    );
  }
  async onMyWay(venueId: string | null, etaMinutes = 15) {
    await this.groupAction('presence', { venueId, etaMinutes, scope: 'travel' });
  }
  async checkIn(venueId: string | null) {
    await this.groupAction('presence', { venueId, scope: 'member' });
  }
  get remainingSlots() {
    return this.session
      ? Math.max(0, 300 - applyOperations(this.session.snapshot, this.session.outbox).items.length)
      : 300;
  }
  get pending() {
    return this.session?.outbox.length || 0;
  }
  get rejectedChanges() {
    const rejected = new Set(this.session?.rejectedOperationIds);
    return this.session?.outbox.filter((op) => rejected.has(op.id)).length ?? 0;
  }
  private discardOperations(s: SharedSession, ids: Set<string>) {
    this.acknowledge(s, [...ids]);
    for (const id of ids) this.additions.delete(id);
    s.outbox = s.outbox.filter((op) => !ids.has(op.id));
    s.rejectedOperationIds = s.rejectedOperationIds?.filter((id) => !ids.has(id));
  }
  async discardRejectedChanges() {
    const s = this.editableSession();
    const ids = new Set(s.rejectedOperationIds);
    const additions = new Set(
      s.outbox.filter((op) => ids.has(op.id) && op.type === 'add').map((op) => op.itemId),
    );
    for (const op of s.outbox) if (additions.has(op.itemId)) ids.add(op.id);
    this.discardOperations(s, ids);
    await this.save();
    this.failure = undefined;
    this.error = '';
    this.emit();
    await this.sync();
  }
  async renameMember(name: string) {
    const s = this.editableSession();
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 40) throw new Error('Use a name between 1 and 40 characters.');
    if (!safeSharedText(trimmed)) throw new Error(SHARED_CONTENT_ERROR);
    const r = (await this.api(s, 'member', {
      name: trimmed,
      installationId: s.installationId,
    })) as MemberResponse;
    if (this.session !== s) return;
    Object.assign(s, { memberToken: r.memberToken, memberId: r.memberId, memberName: trimmed });
    this.apply(s, r.snapshot);
    await this.save();
    this.connect();
  }
  get pendingOnlineActions() {
    return this.session?.onlineActions?.length ?? 0;
  }
  async retryOnlineActions() {
    const s = this.session;
    if (!s) throw new Error('Open a group first.');
    await this.save(s);
    for (const intent of [...(s.onlineActions ?? [])]) {
      if (this.session !== s) throw new Error('Active plan changed. Open the invite again.');
      await this.onlineAction(s, intent.method, intent.key, intent.input);
    }
  }
  private async onlineAction(
    s: SharedSession,
    method: OnlineActionIntent['method'],
    key: string,
    input: Record<string, unknown>,
  ) {
    if (this.deleting) throw new Error('Group data deletion is in progress. Try again.');
    if (!s.memberToken && !(method === 'safety' && input.action === 'report'))
      await this.renameMember(s.memberName || 'Friend');
    if (this.session !== s) throw new Error('Active plan changed. Open the invite again.');
    let created = false;
    let intent = s.onlineActions?.find((entry) => entry.method === method && entry.key === key);
    if (!intent) {
      created = true;
      intent = {
        id: 'action-' + unique(),
        method,
        key,
        input: JSON.parse(JSON.stringify(input)),
      };
      const pending = [...(s.onlineActions ?? []), intent];
      assertOnlineActionCapacity(pending);
      s.onlineActions = pending;
      this.actionAdditions.set(intent.id, intent);
      this.emit();
    }
    // No mutation may start until its stable identity is durable. Hydration
    // preserves this journal, but only a user action calls this method again.
    try {
      await this.save(s);
    } catch (error) {
      if (created && error instanceof OnlineActionCapacityError) {
        this.actionAdditions.delete(intent.id);
        s.onlineActions = s.onlineActions?.filter((entry) => entry.id !== intent!.id);
        this.emit();
      }
      throw error;
    }
    if (this.session !== s) throw new Error('Active plan changed. Open the invite again.');
    const accepted = () => {
      const identity = sessionIdentity(s);
      const ids = this.actionAcknowledgements.get(identity) ?? new Set<string>();
      ids.add(intent!.id);
      this.actionAcknowledgements.set(identity, ids);
      this.actionAdditions.delete(intent!.id);
      s.onlineActions = s.onlineActions?.filter((entry) => entry.id !== intent!.id);
    };
    const finish = async () => {
      accepted();
      try {
        await this.save(s);
      } catch (error) {
        // The server may have committed while local acknowledgement failed.
        // Keep the original identity available for an explicit retry.
        this.actionAcknowledgements.get(sessionIdentity(s))?.delete(intent!.id);
        s.onlineActions = [
          ...(s.onlineActions ?? []).filter((entry) => entry.id !== intent!.id),
          intent!,
        ];
        this.actionAdditions.set(intent!.id, intent!);
        throw error;
      }
    };
    let result;
    try {
      result = await this.api(s, method, {
        ...intent.input,
        requestId: intent.id,
      });
    } catch (error) {
      if (this.session === s && error instanceof GroupRequestError && !error.retryable) {
        await finish();
        // A stale expectedVersion must refresh before another explicit payment.
        // This read cannot replay the rejected mutation.
        if (
          this.session === s &&
          error.status === 409 &&
          ['paymentRounds', 'presence', 'ratings', 'comeHere'].includes(method)
        ) {
          try {
            const fresh = await this.api(s, 'snapshot');
            if (this.session === s) {
              this.apply(s, fresh);
              await this.save(s);
            }
          } catch {
            // Keep the original actionable rejection when refresh is offline.
          }
        }
      }
      throw error;
    }
    if (this.session !== s) throw new Error('Active plan changed. Open the invite again.');
    const snapshot = result?.snapshot || result;
    if (snapshot?.items) this.apply(s, snapshot);
    await finish();
    return { result, input: intent.input };
  }
  private async groupAction(path: GroupMethod, body: unknown) {
    const s = this.editableSession();
    if (!s.memberToken) await this.renameMember(s.memberName || 'Friend');
    const snapshot = (await this.api(s, path, body)) as QueueSnapshot;
    this.apply(s, snapshot);
    await this.save();
    return snapshot;
  }
  async groupLifecycle(
    action: 'save' | 'end' | 'start' | 'leave' | 'join',
    name?: string,
    operationId = 'evening-' + unique(),
    nextAdminMemberId?: string,
  ) {
    const s = this.editableSession();
    if (this.pending) {
      await this.sync();
      if (this.pending) throw Error('Sync or review pending edits before managing this evening.');
    }
    if (this.session !== s) throw Error('The active group changed. Open it again.');
    await this.groupAction('lifecycle', {
      action,
      name,
      operationId,
      nextAdminMemberId,
      eveningRevision: s.snapshot.metadata?.eveningRevision ?? 1,
    });
    if (action === 'leave') {
      delete s.pushToken;
      await this.save();
    }
  }
  async discardEndedEveningEdits() {
    const s = this.editableSession();
    if (
      !s.snapshot.metadata?.eveningClosedAt &&
      !s.snapshot.metadata?.leftTonight &&
      !s.outbox.some(
        (op) =>
          (op.eveningRevision ?? 1) !== (s.snapshot.metadata?.eveningRevision ?? 1) ||
          (op.participationRevision ?? 1) !== (s.snapshot.metadata?.participationRevision ?? 1),
      )
    )
      throw Error('These edits still belong to the active evening.');
    const pending = s.outbox;
    s.outbox = [];
    try {
      await this.save();
      const stored = await this.deps.readState<SharedSession>('convexSession');
      if (
        !stored ||
        stored.token !== s.token ||
        stored.outbox.some((op) => pending.some((old) => old.id === op.id))
      )
        throw Error('Could not verify removal of pending edits. Try again.');
    } catch (error) {
      if (this.session === s)
        s.outbox = [
          ...pending,
          ...s.outbox.filter((op) => !pending.some((old) => old.id === op.id)),
        ];
      throw error;
    }
    this.emit();
  }
  async paymentRound(action: 'start' | 'paid' | 'undo') {
    const state = this.session?.snapshot.metadata?.paymentRounds;
    const s = this.editableSession();
    if (action === 'start') return this.groupAction('paymentRounds', { action }).then(() => {});
    await this.onlineAction(s, 'paymentRounds', action, {
      action,
      id: action === 'undo' ? state?.lastPayment?.id : 'payment-' + unique(),
      expectedVersion: state?.version,
      expectedRoundId: state?.generation ?? null,
    });
  }
  async startRatingRound(venueId: string, venueName: string) {
    const s = this.editableSession();
    const input = { action: 'start', venueId, venueName };
    await this.onlineAction(s, 'ratings', canonicalActionInput(input), {
      ...input,
      expectedState: ratingStartActionState(s.snapshot, venueId),
    });
  }
  async voteRating(roundId: string, score: number) {
    const s = this.editableSession();
    // Choosing a newer score supersedes older unfinished choices for this round.
    // Their acknowledgements commit atomically with the new durable intent.
    const superseded =
      s.onlineActions?.filter(
        (entry) =>
          entry.method === 'ratings' &&
          entry.input.action === 'vote' &&
          entry.input.roundId === roundId &&
          entry.input.score !== score,
      ) ?? [];
    if (superseded.length) {
      const key = sessionIdentity(s),
        ids = this.actionAcknowledgements.get(key) ?? new Set<string>();
      for (const entry of superseded) {
        ids.add(entry.id);
        this.actionAdditions.delete(entry.id);
      }
      this.actionAcknowledgements.set(key, ids);
      s.onlineActions = s.onlineActions?.filter((entry) => !ids.has(entry.id));
    }
    await this.onlineAction(s, 'ratings', canonicalActionInput([roundId, score]), {
      action: 'vote',
      roundId,
      score,
      expectedState: ratingActionState(s.snapshot, roundId),
    });
  }
  async revealRatingRound(roundId: string) {
    await this.groupAction('ratings', { action: 'reveal', roundId });
  }
  async saveRoute(
    name: string,
    plan: RoutePlan,
  ): Promise<{ route: SavedGroupRoute; invite: string }> {
    assertShareableRoute(plan);
    const session = this.editableSession();
    const { result: snapshot, input } = await this.onlineAction(
      session,
      'routes',
      canonicalActionInput([name, plan]),
      {
        action: 'save',
        id: 'route-' + unique(),
        name,
        plan,
      },
    );
    const route = snapshot.metadata?.routes.find((r: SavedGroupRoute) => r.id === input.id);
    if (!route) throw new Error('The route was not saved. Try again.');
    if (this.session !== session) throw new Error('Active plan changed. Open the invite again.');
    return { route, invite: this.shareUrl + '&route=' + encodeURIComponent(route.id) };
  }
  async removeRoute(id: string) {
    await this.groupAction('routes', { action: 'remove', id });
  }
  operation(op: Omit<QueueOperation, 'id'>) {
    this.operations([op]);
  }
  /**
   * Queue edits made by one gesture together: one rendered update, one durable
   * save and one sync for all of them, in order, instead of one per row.
   */
  private operations(ops: Omit<QueueOperation, 'id'>[]) {
    this.assertEditable();
    if (!this.session || !ops.length) return;
    if (
      this.session.snapshot.metadata?.eveningClosedAt ||
      this.session.snapshot.metadata?.leftTonight
    )
      throw Error('Open Group to join an active evening before changing stops.');
    for (const op of ops) {
      const operation = {
        ...op,
        ...groupOperationPrivacy(),
        eveningRevision: this.session.snapshot.metadata?.eveningRevision ?? 1,
        participationRevision: this.session.snapshot.metadata?.participationRevision ?? 1,
        id: this.session.installationId + '-' + unique(),
      };
      this.session.outbox.push(operation);
      this.additions.set(operation.id, operation);
    }
    this.status = this.active ? 'syncing' : 'offline';
    this.emit();
    void this.save()
      .then(() => {
        if (this.active) return this.sync();
      })
      .catch(() => {
        this.status = 'offline';
        this.error = 'Could not save changes on this device';
        this.emit();
      });
  }
  add(item: PlannedBeer) {
    this.assertEditable();
    if (
      this.session &&
      applyOperations(this.session.snapshot, this.session.outbox).items.some(
        (x) => !x.deleted && x.venueId === item.venueId,
      )
    )
      return true;
    const items = this.session
      ? applyOperations(this.session.snapshot, this.session.outbox).items
      : [];
    if (items.length >= 300) {
      this.error = 'Queue limit reached (300 bars). Start a new evening from your personal queue.';
      this.emit();
      return false;
    }
    this.operation({
      type: 'add',
      itemId: item.id,
      item: { ...item, rank: Math.max(-1, ...items.map((x) => x.rank)) + 1 },
    });
    return true;
  }
  countBeer(id: string, delta: 1 | -1) {
    this.assertEditable();
    const memberId = this.session?.memberId;
    if (!memberId) throw new Error('Join the group to count your beers.');
    this.operation({ type: 'drink', itemId: id, memberId, delta });
  }
  patch(id: string, patch: QueueOperation['patch']) {
    this.assertEditable();
    if (patch?.note && patch.note.length > 2000) {
      this.error = 'Notes can contain up to 2000 characters.';
      this.emit();
      return;
    }
    if (patch?.note && !safeSharedText(patch.note)) {
      this.error = SHARED_CONTENT_ERROR;
      this.emit();
      return;
    }
    this.operation({ type: 'patch', itemId: id, patch });
  }
  remove(id: string) {
    this.assertEditable();
    if (this.session)
      this.discardOperations(
        this.session,
        new Set(this.session.outbox.filter((op) => op.itemId === id).map((op) => op.id)),
      );
    this.operation({ type: 'remove', itemId: id });
  }
  move(id: string, delta: number) {
    this.assertEditable();
    if (!this.session) return;
    const items = applyOperations(this.session.snapshot, this.session.outbox)
        .items.filter((x) => !x.deleted)
        .sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id)),
      i = items.findIndex((x) => x.id === id),
      j = i + delta;
    if (i < 0 || j < 0 || j >= items.length) return;
    const before = delta < 0 ? items[j - 1]?.rank : items[j].rank,
      after = delta < 0 ? items[j].rank : items[j + 1]?.rank;
    this.patch(id, {
      rank:
        before === undefined ? after! - 1 : after === undefined ? before + 1 : (before + after) / 2,
    });
  }
  reorderBar(venueId: string, beforeVenueId: string | undefined, done: boolean) {
    this.assertEditable();
    if (!this.session) return;
    const items = applyOperations(this.session.snapshot, this.session.outbox)
      .items.filter((x) => !x.deleted)
      .sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id));
    const ordered = reorderPlannedBar(items, venueId, beforeVenueId, done);
    if (ordered === items) return;
    const ranks = new Map(items.map((item) => [item.id, item.rank]));
    // Rank patches carry no notes, so they need none of patch()'s note checks.
    this.operations(
      ordered.flatMap((item, rank) =>
        ranks.get(item.id) === rank
          ? []
          : [{ type: 'patch' as const, itemId: item.id, patch: { rank } }],
      ),
    );
  }
  async sync(automatic = false, review = false): Promise<void> {
    if (
      this.deleting ||
      this.transitioning ||
      !this.active ||
      !this.session ||
      this.session.baseUrl !== SHARED_BASE_URL
    )
      return;
    if (automatic && this.failure?.session === this.session && !this.failure.retryable) return;
    if (this.running) {
      const waiting = this.session;
      await this.waitForSync;
      if (review) return this.sync(false, true);
      if (
        this.active &&
        this.session === waiting &&
        waiting.outbox.length &&
        (!automatic || !this.retryTimer)
      )
        await this.sync(automatic);
      return;
    }
    this.clearRetry();
    if (!automatic) {
      this.retryDelay = 1000;
      this.failure = undefined;
    }
    this.running = true;
    this.waitForSync = new Promise((resolve) => {
      this.finishSync = resolve;
    });
    const s = this.session,
      version = this.activityVersion;
    let success = false;
    if (s.outbox.length) {
      this.status = 'syncing';
      this.emit();
    }
    try {
      await this.save();
      do {
        const batch = this.viewSession(s) ? [] : s.outbox.slice(0, 10),
          snapshot = (await this.api(
            s,
            batch.length ? 'apply' : 'snapshot',
            batch.length ? batch : undefined,
            { review },
          )) as QueueSnapshot;
        if (this.session !== s) return;
        this.acknowledge(
          s,
          batch.map((x) => x.id),
        );
        const accepted = new Set(batch.map((x) => x.id));
        s.outbox = s.outbox.filter((x) => !accepted.has(x.id));
        this.apply(s, snapshot);
        this.emit();
        await this.save();
      } while (this.active && !this.viewSession(s) && s.outbox.length);
      if (!this.viewSession(s) && s.snapshot.metadata && !s.memberToken && this.active)
        await this.renameMember(s.memberName || 'Friend');
      if (this.active && this.session === s) {
        this.status = 'synced';
        this.connection = 'connected';
        this.error = '';
        this.failure = undefined;
        this.retryDelay = 1000;
        success = true;
      }
    } catch (e) {
      if (this.active && this.session === s && version === this.activityVersion) {
        this.failure = {
          session: s,
          retryable: e instanceof GroupRequestError ? e.retryable : e instanceof TypeError,
        };
        // A retryable failure after reaching the service is a lost connection.
        // During startup it stays a connection attempt; retries continue.
        if (this.failure.retryable && this.connection === 'connected')
          this.connection = 'disconnected';
        this.status = 'offline';
        this.error =
          e instanceof TypeError
            ? 'Connection unavailable · saved changes will retry'
            : e instanceof Error
              ? e.message + ' · changes remain saved on this device'
              : 'Connection unavailable · saved changes will retry';
        if (e instanceof GroupRequestError && !e.retryable && e.rejectedOperationIds.length) {
          const pending = new Set(s.outbox.map((op) => op.id));
          s.rejectedOperationIds = [
            ...new Set([...(s.rejectedOperationIds ?? []), ...e.rejectedOperationIds]),
          ].filter((id) => pending.has(id));
          try {
            await this.save();
          } catch {
            this.error = 'Could not save changes on this device';
          }
        }
      }
    } finally {
      this.running = false;
      this.finishSync?.();
      this.finishSync = undefined;
      this.emit();
      // Edits can arrive while the final snapshot is being persisted, after the drain loop checked it.
      if (success && this.active && this.session === s && !this.viewSession(s) && s.outbox.length)
        void this.sync(true);
      else if (
        this.failure?.session === s &&
        this.failure.retryable &&
        version === this.activityVersion
      )
        this.retry(s);
    }
  }
}
export type { SharedSession };
