import { relocatePreviewGroups } from './saved-group-origin';
import { chooseDeviceGroupAccess, type IdentityGroupAccess } from './identity-group-access';
import { reorderPlannedBar } from './tonight';
import {
  groupBackend,
  groupOperationPrivacy,
  shareGroupPaymentDetails,
  type GroupBackend,
  type GroupMethod,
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
} from './shared-protocol';
import type { PlannedBeer } from './domain';
import type { RoutePlan } from './routes';
import { assertShareableRoute, hasGpsRouteEndpoint } from './route-privacy';
import { safeSharedText, SHARED_CONTENT_ERROR } from './content-safety';
export type SharedStatus = 'personal' | 'syncing' | 'synced' | 'offline';
type GroupIdentity = Pick<
  SharedSession,
  'memberToken' | 'adminToken' | 'memberId' | 'memberName' | 'viewToken' | 'pushToken'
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
  readState: <T>(key: string) => Promise<T | null>;
  writeState: (key: string, value: unknown) => Promise<void>;
};
const defaults: SharedQueueDependencies = {
  readState: async <T>(key: string) => (await import('./storage')).readState<T>(key),
  writeState: async (key, value) => (await import('./storage')).writeState(key, value),
  request: (...args) => groupBackend.request(...args),
  subscribe: (...args) => groupBackend.subscribe(...args),
  close: () => groupBackend.close(),
};
export class SharedQueueSync {
  session: SharedSession | null = null;
  status: SharedStatus = 'personal';
  error = '';
  private running = false;
  private waitForSync = Promise.resolve();
  private finishSync?: () => void;
  private writes = Promise.resolve();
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
  constructor(
    private changed: (plan: PlannedBeer[] | null) => void,
    deps: Partial<SharedQueueDependencies> = {},
  ) {
    this.deps = { ...defaults, ...deps };
  }
  setListener(listener: ((plan: PlannedBeer[] | null) => void) | null) {
    this.changed = listener || (() => {});
  }
  private viewSession(s: SharedSession) {
    return s.token.startsWith('view.') || s.snapshot.access === 'view';
  }
  get unavailable() {
    return !!this.session && this.session.baseUrl !== SHARED_BASE_URL;
  }
  get readonly() {
    return !!this.session && (this.unavailable || this.viewSession(this.session));
  }
  private assertEditable() {
    if (this.unavailable) throw new Error('Open a new invite to reconnect to this group.');
    if (this.readonly) throw new Error('This group is view-only.');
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
    if (!s.token.startsWith('view.')) return;
    delete s.pushToken;
    delete s.memberToken;
    delete s.adminToken;
    delete s.memberId;
    delete s.viewToken;
    s.memberName = 'View only';
    s.installationId = '';
    s.outbox = [];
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
        memberName: 'View only',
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
      adminToken: s.adminToken,
      memberId: s.memberId,
      memberName,
      pushToken: s.pushToken,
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
    this.session = null;
    this.identities = {};
    this.forgottenIdentities.clear();
    this.status = 'personal';
    this.error = '';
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
      if (this.forgottenIdentities.has(key) || !identity.memberToken) return [];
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
    await this.deps.writeState('convexSession', null);
    await this.deps.writeState('convexGroupIdentities', groups);
    await this.save();
    this.emit();
    this.setActive(true);
  }
  private save() {
    if (this.session) this.remember(this.session);
    const state = this.session ? JSON.parse(JSON.stringify(this.session)) : null,
      identities = JSON.parse(JSON.stringify(this.identities));
    this.writes = this.writes
      .catch(() => {})
      .then(async () => {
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
        await this.deps.writeState('convexSession', state);
      });
    return this.writes;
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
    if (token?.startsWith('view.') && body !== undefined)
      throw new Error('This group is view-only.');
    const credentials = token
      ? {
          token,
          ...(evening ?? {}),
          ...(!isViewToken(token) && identity?.memberToken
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
      const accepted = new Set(snapshot.acceptedOperationIds);
      s.outbox = s.outbox.filter((op) => !accepted.has(op.id));
    }
    if (snapshot.memberId) s.memberId = snapshot.memberId;
    s.snapshot = snapshot;
    this.sanitizeSession(s);
    this.snapshotStamp++;
    this.emit();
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
      await this.save();
      this.status = 'offline';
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
    if (active) this.connect();
    else {
      this.stopLive();
      this.abortRequests();
    }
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
  private stopLive() {
    this.generation++;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.subscriptionIdentity = '';
  }
  private connect(): void {
    const s = this.session;
    if (!this.active || !s || s.baseUrl !== SHARED_BASE_URL) return;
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
        this.status = s.outbox.length ? 'syncing' : 'synced';
        this.error = '';
        this.emit();
        void this.save().catch(() => {
          if (current()) {
            this.error = 'Could not save this group on this device';
            this.emit();
          }
        });
      },
      (connected) => {
        if (!current()) return;
        if (connected) void this.sync();
        else {
          this.status = 'offline';
          this.emit();
        }
      },
      (error) => {
        if (!current()) return;
        this.status = 'offline';
        this.error = error.message;
        this.emit();
      },
    );
    void this.sync();
  }
  async create(plan: PlannedBeer[], name = '') {
    this.assertEditable();
    if (this.session) throw new Error('Leave the existing shared queue before creating another.');
    await this.createGroup(plan, name);
  }
  private async createGroup(plan: PlannedBeer[], name: string) {
    if (!name.trim()) throw new Error('Enter your name.');
    if (plan.length > 300) throw new Error('A shared queue can contain up to 300 beers.');
    const installationId = await this.identity(),
      result = await this.request(SHARED_BASE_URL, 'create', undefined, {
        name: name.trim(),
        installationId,
      });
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
    };
    this.stopLive();
    this.session = s;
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
    await this.save();
    this.emit();
    await this.waitForSync;
    this.connect();
    await this.sync();
  }
  async join(invite: string, name?: string) {
    const { token, baseUrl } = parseInvite(invite);
    if (this.session?.token === token && this.session.baseUrl === baseUrl) {
      if (!this.readonly && name?.trim() && name.trim() !== this.session.memberName)
        await this.renameMember(name);
      return;
    }
    if (this.pending) throw new Error('Sync your pending changes before joining another queue.');
    const viewer = isViewToken(token),
      s: SharedSession = {
        token,
        baseUrl,
        installationId: viewer ? '' : await this.identity(),
        outbox: [],
        snapshot: { revision: 0, items: [], ...(viewer ? { access: 'view' } : {}) },
        ...(!viewer ? this.identities[this.identityKey({ baseUrl, token })] : {}),
      };
    const memberName = name?.trim() || s.memberName || '';
    if (viewer) {
      s.snapshot = (await this.api(s, 'snapshot')) as QueueSnapshot;
      this.sanitizeSession(s);
    } else if (s.memberToken && (!name?.trim() || name.trim() === s.memberName)) {
      s.snapshot = (await this.api(s, 'snapshot')) as QueueSnapshot;
    } else {
      const member = (await this.api(s, 'member', {
        name: memberName,
        installationId: s.installationId,
      })) as MemberResponse;
      Object.assign(s, {
        memberToken: member.memberToken,
        memberId: member.memberId,
        memberName,
        snapshot: member.snapshot,
      });
    }
    if (s.snapshot.memberId) s.memberId = s.snapshot.memberId;
    this.forgottenIdentities.delete(this.identityKey(s));
    this.stopLive();
    this.session = s;
    this.status = 'synced';
    await this.save();
    this.emit();
    this.connect();
  }
  async leave() {
    if (this.pending) throw new Error('Sync your pending changes before leaving this queue.');
    if (this.session?.pushToken && !this.unavailable) await this.disablePush();
    if (this.session) this.remember(this.session);
    this.stopLive();
    this.abortRequests();
    this.session = null;
    this.status = 'personal';
    this.error = '';
    await this.save();
    this.emit();
  }
  async deleteGroupIdentity(invite: string) {
    const { token, baseUrl } = parseInvite(invite),
      key = this.identityKey({ token, baseUrl });
    const current = this.session && this.identityKey(this.session) === key ? this.session : null;
    const identity = current || this.identities[key];
    if (!identity) return;
    this.deleting = true;
    if (current) this.stopLive();
    try {
      await this.waitForSync;
      await this.network;
      if (!isViewToken(token) && identity.memberToken) {
        const result = await this.request(baseUrl, 'deleteMembership', token, undefined, identity);
        if (result?.deleted !== true)
          throw new Error('Deletion could not finish. Please try again.');
      }
      this.forgottenIdentities.add(key);
      delete this.identities[key];
      if (current) {
        this.abortRequests();
        this.session = null;
        this.status = 'personal';
        this.error = '';
      }
      await this.save();
      this.emit();
    } finally {
      this.deleting = false;
      if (this.session) this.connect();
    }
  }
  async deleteAllMemberships() {
    if (this.session) this.remember(this.session);
    for (const group of this.savedGroups) await this.deleteGroupIdentity(group.invite);
  }
  async flushForRestart() {
    await this.save();
  }
  async reportContent(report: ContentReport): Promise<string> {
    const s = this.session;
    if (!s) throw new Error('Open a group first.');
    const result = await this.api(s, 'safety', { action: 'report', ...report });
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
    await this.groupAction('presence', { venueId });
  }
  async journey(action: 'travel' | 'arrive' | 'cancel', venueId?: string, etaMinutes = 15) {
    await this.groupAction('presence', { scope: 'journey', action, venueId, etaMinutes });
  }
  async comeHere() {
    await this.groupAction('comeHere', {});
  }
  async readNotifications(revision: number) {
    await this.groupAction('notifications', { action: 'read', revision });
  }
  async enablePush(pushToken: string, language: string) {
    const s = this.editableSession();
    await this.groupAction('notifications', { action: 'subscribe', pushToken, language });
    if (this.session !== s) return;
    if (s.pushToken && s.pushToken !== pushToken)
      await this.groupAction('notifications', {
        action: 'unsubscribe',
        pushToken: s.pushToken,
      });
    s.pushToken = pushToken;
    await this.save();
    this.emit();
  }
  async disablePush() {
    const s = this.editableSession();
    if (!s.pushToken) return;
    await this.groupAction('notifications', { action: 'unsubscribe', pushToken: s.pushToken });
    delete s.pushToken;
    await this.save();
    this.emit();
  }
  async openNotificationGroup(groupId: string) {
    if (this.session?.snapshot.metadata?.notificationGroupId === groupId) return;
    if (this.pending) throw new Error('Sync your pending changes before opening another group.');
    const found = Object.entries(this.identities).find(
      ([, identity]) => identity.notificationGroupId === groupId,
    );
    if (!found)
      throw new Error('Open this group from your saved groups to view its notifications.');
    const [key] = found,
      separator = key.lastIndexOf('#');
    await this.join(inviteUrl(key.slice(0, separator), key.slice(separator + 1)));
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
    await this.groupAction('paymentRounds', {
      action,
      id: action === 'undo' ? state?.lastPayment?.id : 'payment-' + unique(),
      expectedVersion: state?.version,
    });
  }
  async startRatingRound(venueId: string, venueName: string) {
    await this.groupAction('ratings', { action: 'start', venueId, venueName });
  }
  async voteRating(roundId: string, score: number) {
    await this.groupAction('ratings', { action: 'vote', roundId, score });
  }
  async revealRatingRound(roundId: string) {
    await this.groupAction('ratings', { action: 'reveal', roundId });
  }
  async saveRoute(
    name: string,
    plan: RoutePlan,
  ): Promise<{ route: SavedGroupRoute; invite: string }> {
    assertShareableRoute(plan);
    const id = 'route-' + unique(),
      snapshot = await this.groupAction('routes', { action: 'save', id, name, plan }),
      route = snapshot.metadata?.routes.find((r) => r.id === id);
    if (!route) throw new Error('The route was not saved. Try again.');
    return { route, invite: this.shareUrl + '&route=' + encodeURIComponent(id) };
  }
  async removeRoute(id: string) {
    await this.groupAction('routes', { action: 'remove', id });
  }
  operation(op: Omit<QueueOperation, 'id'>) {
    this.assertEditable();
    if (!this.session) return;
    if (
      this.session.snapshot.metadata?.eveningClosedAt ||
      this.session.snapshot.metadata?.leftTonight
    )
      throw Error('Open Group to join an active evening before changing stops.');
    this.session.outbox.push({
      ...op,
      ...groupOperationPrivacy(),
      eveningRevision: this.session.snapshot.metadata?.eveningRevision ?? 1,
      participationRevision: this.session.snapshot.metadata?.participationRevision ?? 1,
      id: this.session.installationId + '-' + unique(),
    });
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
    ordered.forEach((item, rank) => {
      if (items.find((x) => x.id === item.id)?.rank !== rank) this.patch(item.id, { rank });
    });
  }
  async sync(review = false): Promise<void> {
    if (this.deleting || !this.active || !this.session || this.session.baseUrl !== SHARED_BASE_URL)
      return;
    if (this.running) {
      await this.waitForSync;
      if (review) return this.sync(true);
      return;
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
      do {
        const batch = this.viewSession(s) ? [] : s.outbox.slice(0, 10),
          snapshot = (await this.api(
            s,
            batch.length ? 'apply' : 'snapshot',
            batch.length ? batch : undefined,
            { review },
          )) as QueueSnapshot;
        if (this.session !== s) return;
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
        this.error = '';
        success = true;
      }
    } catch (e) {
      if (this.active && this.session === s && version === this.activityVersion) {
        this.status = 'offline';
        this.error =
          e instanceof TypeError
            ? 'Connection unavailable · saved changes will retry'
            : e instanceof Error
              ? e.message + ' · changes remain saved on this device'
              : 'Connection unavailable · saved changes will retry';
      }
    } finally {
      this.running = false;
      this.finishSync?.();
      this.finishSync = undefined;
      this.emit();
      // Edits can arrive while the final snapshot is being persisted, after the drain loop checked it.
      if (success && this.active && this.session === s && !this.viewSession(s) && s.outbox.length)
        void this.sync();
    }
  }
}
export type { SharedSession };
