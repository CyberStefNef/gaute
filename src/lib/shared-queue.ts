import { reorderPlannedBar } from './tonight';
import { createLiveStream } from './live-stream';
import {
  SHARED_BASE_URL,
  applyOperations,
  parseInvite,
  visibleItems,
  isViewToken,
  inviteUrl,
  type QueueOperation,
  type QueueSnapshot,
  type SharedSession,
  type SharedItem,
  type SavedGroupRoute,
} from './shared-protocol';
import type { PlannedBeer } from './domain';
import type { RoutePlan } from './routes';
export type SharedStatus = 'personal' | 'syncing' | 'synced' | 'offline';
type GroupIdentity = Pick<
  SharedSession,
  'memberToken' | 'adminToken' | 'memberId' | 'memberName' | 'viewToken' | 'pushToken'
> & { notificationGroupId?: string };
type RememberedGroup = GroupIdentity & { label?: string };
export type SavedGroup = { invite: string; label: string; memberName: string; current: boolean };
type MemberResponse = { memberToken: string; memberId: string; snapshot: QueueSnapshot };
const unique = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
class QueueRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
type Timer = ReturnType<typeof setTimeout>;
export type LiveSocket = {
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  send: (data: string) => void;
  close: () => void;
};
export type SharedQueueDependencies = {
  readState: <T>(key: string) => Promise<T | null>;
  writeState: (key: string, value: unknown) => Promise<void>;
  fetch: typeof fetch;
  socket: (url: string) => LiveSocket;
  later: (callback: () => void, delay: number) => Timer;
  cancel: (timer: Timer) => void;
  random: () => number;
};
const defaults: SharedQueueDependencies = {
  readState: async <T>(key: string) => (await import('./storage')).readState<T>(key),
  writeState: async (key, value) => (await import('./storage')).writeState(key, value),
  fetch: (...args) => fetch(...args),
  socket: (url) => createLiveStream(url),
  later: (callback, delay) => setTimeout(callback, delay),
  cancel: (timer) => clearTimeout(timer),
  random: Math.random,
};
export { joinParameters } from './app-links';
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
  private active = false;
  private socket?: LiveSocket;
  private socketIdentity = '';
  private generation = 0;
  private retry?: Timer;
  private heartbeat?: Timer;
  private deadline?: Timer;
  private attempt = 0;
  private requests = new Set<AbortController>();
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
  get readonly() {
    return !!this.session && this.viewSession(this.session);
  }
  private assertEditable() {
    if (this.readonly) throw new Error('This group is view-only.');
  }
  private editableSession() {
    this.assertEditable();
    if (!this.session) throw new Error('Join a group first.');
    return this.session;
  }
  private sanitizeViewer(s: SharedSession) {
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
    this.sanitizeViewer(s);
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
      label: members.map((m) => m.name).join(' · ') || memberName,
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
  private save() {
    if (this.session) this.remember(this.session);
    const state = this.session ? JSON.parse(JSON.stringify(this.session)) : null,
      identities = JSON.parse(JSON.stringify(this.identities));
    this.writes = this.writes
      .catch(() => {})
      .then(async () => {
        // Another browser tab may have saved a different group since this controller hydrated.
        const stored =
            await this.deps.readState<Record<string, RememberedGroup>>('sharedGroupIdentities'),
          merged = { ...this.currentIdentities(stored), ...this.currentIdentities(identities) };
        await this.deps.writeState('sharedGroupIdentities', merged);
        this.identities = { ...merged, ...this.identities };
        await this.deps.writeState('sharedSession', state);
      });
    return this.writes;
  }
  private async request(
    base: string,
    path: string,
    token?: string,
    body?: unknown,
    identity?: GroupIdentity,
  ) {
    if (base !== SHARED_BASE_URL) throw new Error('Use a gaute.beer group.');
    if (token?.startsWith('view.') && body !== undefined)
      throw new Error('This group is view-only.');
    if (token?.startsWith('view.')) identity = undefined;
    const controller = new AbortController(),
      timer = this.deps.later(() => controller.abort(), 12000);
    this.requests.add(controller);
    try {
      const r = await this.deps.fetch(base + path, {
        method: body !== undefined ? 'POST' : 'GET',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
          ...(identity?.memberToken ? { 'X-Queue-Member': identity.memberToken } : {}),
          ...(identity?.adminToken ? { 'X-Queue-Admin': identity.adminToken } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal,
      });
      const result = await r.json();
      if (!r.ok) throw new QueueRequestError(result.error || 'Shared queue unavailable', r.status);
      return result;
    } finally {
      this.requests.delete(controller);
      this.deps.cancel(timer);
    }
  }
  private api(s: SharedSession, path: string, body?: unknown) {
    const version = this.activityVersion;
    const task = this.network.then(async () => {
      if (version !== this.activityVersion) throw new Error('Connection paused');
      const stamp = this.snapshotStamp,
        result = await this.request(s.baseUrl, path, s.token, body, s);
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
    // An equal-revision HTTP response can have an older member projection than a live message.
    if (
      !live &&
      snapshot.revision === s.snapshot.revision &&
      this.replyStamp.get(snapshot) !== this.snapshotStamp
    )
      return;
    if (snapshot.memberId && s.memberId !== snapshot.memberId) {
      const old = s.memberId;
      s.memberId = snapshot.memberId;
      s.outbox = s.outbox.map((op) => {
        if (op.type === 'drink' && op.memberId === old)
          return { ...op, memberId: snapshot.memberId };
        if (op.type === 'add' && old && op.item?.beerCounts && old in op.item.beerCounts) {
          const counts = { ...op.item.beerCounts };
          counts[snapshot.memberId!] = (counts[snapshot.memberId!] || 0) + counts[old];
          delete counts[old];
          return { ...op, item: { ...op.item, beerCounts: counts } };
        }
        return op;
      });
    }
    if (
      snapshot.memberId &&
      !snapshot.metadata?.members.some((member) => member.id === snapshot.memberId)
    )
      s.memberName = '';
    s.snapshot = snapshot;
    this.sanitizeViewer(s);
    this.snapshotStamp++;
    this.emit();
  }
  async hydrate(): Promise<PlannedBeer[] | undefined> {
    const [session, identities] = await Promise.all([
      this.deps.readState<SharedSession>('sharedSession'),
      this.deps.readState<Record<string, RememberedGroup>>('sharedGroupIdentities'),
    ]);
    this.identities = this.currentIdentities(identities);
    // Gaute starts new groups. Remove retired server credentials and pending operations locally.
    if (session && session.baseUrl !== SHARED_BASE_URL) {
      this.session = null;
      this.status = 'personal';
      await this.save();
      this.emit();
      return (await this.deps.readState<PlannedBeer[]>('personalPlan')) || [];
    }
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
      this.sanitizeViewer(session);
      await this.save();
      this.status = 'offline';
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
  /** A backgrounded app owns no socket, heartbeat, retry timer or in-flight request. */
  setActive(active: boolean) {
    if (this.active === active) return;
    this.active = active;
    if (active) {
      this.attempt = 0;
      this.connect();
    } else {
      this.stopLive();
      this.abortRequests();
    }
  }
  private abortRequests() {
    this.activityVersion++;
    for (const controller of this.requests) controller.abort();
  }
  recover() {
    if (this.active) {
      this.stopLive();
      this.attempt = 0;
      this.connect();
    }
  }
  private stopLive() {
    this.generation++;
    for (const timer of [this.retry, this.heartbeat, this.deadline])
      if (timer !== undefined) this.deps.cancel(timer);
    this.retry = this.heartbeat = this.deadline = undefined;
    this.socketIdentity = '';
    const socket = this.socket;
    this.socket = undefined;
    if (socket) {
      socket.onopen = socket.onclose = socket.onerror = socket.onmessage = null;
      try {
        socket.close();
      } catch {}
    }
  }
  private disconnected(): void {
    this.stopLive();
    if (!this.active || !this.session) return;
    this.status = 'offline';
    this.error = 'Connection unavailable · saved changes will retry';
    this.emit();
    const delay =
      Math.min(30000, 1000 * 2 ** Math.min(this.attempt++, 5)) * (0.8 + this.deps.random() * 0.2);
    this.retry = this.deps.later(() => {
      this.retry = undefined;
      this.connect();
    }, delay);
  }
  private connect(): void {
    const s = this.session;
    if (!this.active || !s || s.baseUrl !== SHARED_BASE_URL) return;
    const identity = this.identityKey(s) + '#' + (s.memberToken || '');
    if (this.socket && this.socketIdentity === identity) return;
    this.stopLive();
    this.socketIdentity = identity;
    const generation = this.generation;
    const current = () => this.active && this.session === s && this.generation === generation;
    // A single recovery read (or outbox flush) accompanies each connection attempt, never an idle polling loop.
    void this.sync();
    try {
      const url = new URL('/api/live', s.baseUrl);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = this.deps.socket(url.toString());
      this.socket = socket;
      const failed = () => {
        if (current()) this.disconnected();
      };
      const heartbeat = () => {
        if (this.heartbeat !== undefined) this.deps.cancel(this.heartbeat);
        if (this.deadline !== undefined) this.deps.cancel(this.deadline);
        this.deadline = undefined;
        this.heartbeat = this.deps.later(() => {
          if (!current()) return;
          try {
            socket.send(JSON.stringify({ type: 'ping' }));
            this.deadline = this.deps.later(failed, 10000);
          } catch {
            failed();
          }
        }, 25000);
      };
      this.deadline = this.deps.later(failed, 12000);
      socket.onopen = () => {
        if (current())
          try {
            socket.send(
              JSON.stringify({
                type: 'subscribe',
                token: s.token,
                ...(!this.viewSession(s) && s.memberToken ? { memberToken: s.memberToken } : {}),
              }),
            );
          } catch {
            failed();
          }
      };
      socket.onclose = socket.onerror = failed;
      socket.onmessage = (event) => {
        if (!current()) return;
        try {
          const message = JSON.parse(String(event.data));
          if (message.type === 'pong') {
            heartbeat();
            return;
          }
          if (
            message.type !== 'snapshot' ||
            !Number.isSafeInteger(message.snapshot?.revision) ||
            !Array.isArray(message.snapshot?.items)
          )
            return;
          this.attempt = 0;
          heartbeat();
          this.apply(s, message.snapshot, true);
          this.status = s.outbox.length ? 'syncing' : 'synced';
          this.error = '';
          this.emit();
          void this.save().catch(() => {
            if (current()) {
              this.error = 'Could not save this group on this device';
              this.emit();
            }
          });
        } catch {
          /* Ignore malformed frames without leaking their contents or credentials. */
        }
      };
    } catch {
      if (current()) this.disconnected();
    }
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
      result = await this.request(SHARED_BASE_URL, '/api/queues', undefined, {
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
      s.snapshot = (await this.api(s, '/api/queue')) as QueueSnapshot;
      this.sanitizeViewer(s);
    } else if (s.memberToken && (!name?.trim() || name.trim() === s.memberName)) {
      s.snapshot = (await this.api(s, '/api/queue')) as QueueSnapshot;
    } else {
      const member = (await this.api(s, '/api/members', {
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
    this.stopLive();
    this.session = s;
    this.status = 'synced';
    await this.save();
    this.emit();
    this.connect();
  }
  async leave() {
    if (this.pending) throw new Error('Sync your pending changes before leaving this queue.');
    if (this.session?.pushToken) await this.disablePush();
    if (this.session) this.remember(this.session);
    this.stopLive();
    this.abortRequests();
    this.session = null;
    this.status = 'personal';
    this.error = '';
    await this.save();
    this.emit();
  }
  get shareUrl() {
    const s = this.session;
    return s && (!this.readonly || isViewToken(s.token)) ? inviteUrl(s.baseUrl, s.token) : '';
  }
  get viewShareUrl() {
    const s = this.session;
    if (!s) return '';
    const token = this.readonly ? s.token : s.viewToken;
    return isViewToken(token) ? inviteUrl(s.baseUrl, token) : '';
  }
  async createViewLink(): Promise<string> {
    const s = this.editableSession();
    if (isViewToken(s.viewToken)) return inviteUrl(s.baseUrl, s.viewToken);
    const existing = this.viewLinks.get(s);
    if (existing) return existing;
    const task = (async () => {
      const result = (await this.api(s, '/api/share', {})) as { viewToken?: string };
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
    await this.groupAction('/api/presence', { venueId });
  }
  async journey(action: 'travel' | 'arrive' | 'cancel', venueId?: string, etaMinutes = 15) {
    await this.groupAction('/api/presence', { scope: 'journey', action, venueId, etaMinutes });
  }
  async comeHere() {
    await this.groupAction('/api/come-here', {});
  }
  async readNotifications(revision: number) {
    await this.groupAction('/api/notifications', { action: 'read', revision });
  }
  async enablePush(pushToken: string, language: string) {
    const s = this.editableSession();
    await this.groupAction('/api/notifications', { action: 'subscribe', pushToken, language });
    if (this.session !== s) return;
    if (s.pushToken && s.pushToken !== pushToken)
      await this.groupAction('/api/notifications', {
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
    await this.groupAction('/api/notifications', { action: 'unsubscribe', pushToken: s.pushToken });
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
    await this.groupAction('/api/presence', { venueId, etaMinutes, scope: 'travel' });
  }
  async checkIn(venueId: string | null) {
    await this.groupAction('/api/presence', { venueId, scope: 'member' });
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
    const r = (await this.api(s, '/api/members', {
      name: trimmed,
      installationId: s.installationId,
    })) as MemberResponse;
    if (this.session !== s) return;
    Object.assign(s, { memberToken: r.memberToken, memberId: r.memberId, memberName: trimmed });
    this.apply(s, r.snapshot);
    await this.save();
    this.connect();
  }
  private async groupAction(path: string, body: unknown) {
    const s = this.editableSession();
    if (!s.memberToken) await this.renameMember(s.memberName || 'Friend');
    const snapshot = (await this.api(s, path, body)) as QueueSnapshot;
    this.apply(s, snapshot);
    await this.save();
    return snapshot;
  }
  async paymentRound(action: 'start' | 'paid' | 'undo') {
    const state = this.session?.snapshot.metadata?.paymentRounds;
    await this.groupAction('/api/payment-rounds', {
      action,
      id: action === 'undo' ? state?.lastPayment?.id : 'payment-' + unique(),
      expectedVersion: state?.version,
    });
  }
  async startRatingRound(venueId: string, venueName: string) {
    await this.groupAction('/api/ratings', { action: 'start', venueId, venueName });
  }
  async voteRating(roundId: string, score: number) {
    await this.groupAction('/api/ratings', { action: 'vote', roundId, score });
  }
  async revealRatingRound(roundId: string) {
    await this.groupAction('/api/ratings', { action: 'reveal', roundId });
  }
  async saveRoute(
    name: string,
    plan: RoutePlan,
  ): Promise<{ route: SavedGroupRoute; invite: string }> {
    const id = 'route-' + unique(),
      snapshot = await this.groupAction('/api/routes', { action: 'save', id, name, plan }),
      route = snapshot.metadata?.routes.find((r) => r.id === id);
    if (!route) throw new Error('The route was not saved. Try again.');
    return { route, invite: this.shareUrl + '&route=' + encodeURIComponent(id) };
  }
  async removeRoute(id: string) {
    await this.groupAction('/api/routes', { action: 'remove', id });
  }
  operation(op: Omit<QueueOperation, 'id'>) {
    this.assertEditable();
    if (!this.session) return;
    this.session.outbox.push({ ...op, id: this.session.installationId + '-' + unique() });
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
  async sync(): Promise<void> {
    if (!this.active || !this.session || this.session.baseUrl !== SHARED_BASE_URL) return;
    if (this.running) {
      await this.waitForSync;
      if (this.active && this.pending && this.retry === undefined) await this.sync();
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
            '/api/queue',
            batch.length ? { operations: batch } : undefined,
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
        this.disconnected();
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
export type { SharedSession, SharedItem };
