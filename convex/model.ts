import type { MutationCtx, QueryCtx } from './_generated/server';
import { internal } from './_generated/api';
import type { RoutePlan } from '../src/lib/routes';
import { GPS_ROUTE_SHARING_ERROR, hasGpsRouteEndpoint } from '../src/lib/route-privacy';
import type { Doc } from './_generated/dataModel';
import * as v from 'valibot';
import { QueueError } from './error';
import {
  parseInput,
  nameSchema,
  memberSchema,
  operationSchema,
  operationsSchema,
  ratingSchema,
  routeSchema,
  notificationSchema,
  presenceSchema,
  paymentSchema,
} from './validation';
import {
  type GroupNotification,
  type TravelStatus,
  applyOperations,
  type QueueOperation,
  type QueueSnapshot,
  type SharedItem,
  type ContentReport,
} from '../src/lib/shared-protocol';
import {
  startRoundPayments,
  includeRoundMembers,
  updateRoundPayments,
  RoundPaymentError,
  type RoundPayments,
} from '../src/lib/round-payments';
import { conditionLabel } from '../src/lib/copy';
import { publicPlannedBeer, publicSavedPlan } from '../src/lib/public-prices';
import { visibleSharedText } from '../src/lib/content-safety';
export type QueueHeaders = { memberToken?: string; adminToken?: string };
type Member = {
  id: string;
  name: string;
  tokenHash: string;
  checkedInVenueId?: string;
  checkedInVenueName?: string;
  checkedInAt?: string;
  travel?: TravelStatus;
  notificationsReadRevision?: number;
  lastInviteAt?: number;
  blockedMemberIds?: string[];
  suspended?: boolean;
};
type RatingRound = {
  id: string;
  venueId: string;
  venueName: string;
  status: 'voting' | 'revealed';
  eligibleMemberIds: string[];
  scores: Record<string, number>;
};
type SavedRoute = {
  id: string;
  name: string;
  plan: RoutePlan;
  createdAt: string;
  createdByMemberId?: string;
};
type StoredNotification = GroupNotification & { recipientIds: string[] };
export type Metadata = {
  travel?: TravelStatus;
  notifications?: StoredNotification[];
  paymentRounds?: RoundPayments;
  members: Member[];
  adminMemberId: string;
  currentVenueId?: string;
  currentVenueName?: string;
  currentRoundId?: string;
  viewTokenHash?: string;
  rounds: RatingRound[];
  routes: SavedRoute[];
};
const RECORD_TABLES = ['members', 'items', 'rounds', 'routes', 'notifications'] as const;
type RecordTable = (typeof RECORD_TABLES)[number];
type RecordRow = Doc<RecordTable>;
type InternalState = {
  metadata: Metadata;
  items: SharedItem[];
  group: Doc<'groups'>;
  records: Partial<Record<RecordTable, RecordRow[]>>;
};
const EDIT_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const VIEW_TOKEN = /^view\.([a-f0-9]{64})\.[A-Za-z0-9_-]{43}$/;
function assertEditable(token: string) {
  if (VIEW_TOKEN.test(token)) throw new QueueError(403, 'This invite is view-only');
}
const randomToken = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
};
async function digest(token?: string) {
  if (!token) return '';
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(bytes)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
function cleanName(value: unknown, fallback?: string) {
  return value === undefined && fallback ? fallback : parseInput(nameSchema, value);
}
export const validOperation = (value: unknown): value is QueueOperation =>
  v.is(operationSchema, value);
function memberForHash(state: InternalState, hash: string) {
  return state.metadata.members.find((member) => member.tokenHash === hash);
}
function project(state: InternalState, memberHash: string, access: 'view' | 'edit' = 'edit') {
  const me = memberForHash(state, memberHash);
  const blocked = new Set([
    ...(me?.blockedMemberIds || []),
    ...state.metadata.members.filter((m) => m.suspended).map((m) => m.id),
  ]);
  const visibleMember = (id: string | undefined) => !id || !blocked.has(id);
  const payments = state.metadata.paymentRounds;
  const paymentOrder = payments?.order.filter(visibleMember) || [];
  return {
    access,
    ...(me ? { memberId: me.id } : {}),
    revision: state.group.revision,
    items: state.items
      .filter((x) => visibleMember(x.createdByMemberId))
      .map((x) => ({
        ...publicPlannedBeer(x),
        venue: visibleSharedText(x.venue),
        beer: visibleSharedText(x.beer),
        note: visibleMember(x.noteByMemberId) ? visibleSharedText(x.note, '') : '',
        beerCounts: Object.fromEntries(
          Object.entries(x.beerCounts || {}).filter(([id]) => visibleMember(id)),
        ),
        displayCondition: conditionLabel(x.condition),
      })),
    metadata: {
      travel: state.metadata.travel,
      notificationGroupId: state.group.key,
      notifications:
        access === 'edit' && me
          ? (state.metadata.notifications || [])
              .filter((n) => n.recipientIds.includes(me.id) && visibleMember(n.memberId))
              .map(({ recipientIds: _, ...event }) => ({
                ...event,
                memberName: visibleSharedText(event.memberName),
                venueName: visibleSharedText(event.venueName),
              }))
          : [],
      notificationsReadRevision: me?.notificationsReadRevision || 0,
      paymentRounds:
        payments && paymentOrder.length
          ? {
              ...payments,
              order: paymentOrder,
              nextIndex: Math.max(0, paymentOrder.indexOf(payments.order[payments.nextIndex])),
              counts: Object.fromEntries(
                Object.entries(payments.counts).filter(([id]) => visibleMember(id)),
              ),
              lastPayment:
                payments.lastPayment && visibleMember(payments.lastPayment.memberId)
                  ? payments.lastPayment
                  : undefined,
            }
          : undefined,
      blockedMemberIds: me?.blockedMemberIds || [],
      members: state.metadata.members
        .filter((m) => visibleMember(m.id))
        .map(({ id, name, checkedInVenueId, checkedInVenueName, checkedInAt, travel }) => ({
          id,
          name: visibleSharedText(name),
          checkedInVenueId,
          checkedInVenueName,
          checkedInAt,
          travel,
        })),
      adminMemberId: state.metadata.adminMemberId,
      currentVenueId: state.metadata.currentVenueId,
      currentVenueName: state.metadata.currentVenueId
        ? visibleSharedText(
            state.metadata.currentVenueName ||
              state.items.find((x) => !x.deleted && x.venueId === state.metadata.currentVenueId)
                ?.venue ||
              '',
          )
        : undefined,
      currentRoundId: state.metadata.currentRoundId,
      rounds: state.metadata.rounds.map((round) => ({
        id: round.id,
        venueId: round.venueId,
        venueName: visibleSharedText(round.venueName),
        status: round.status,
        eligibleMemberIds: round.eligibleMemberIds.filter(visibleMember),
        submittedMemberIds: Object.keys(round.scores).filter(visibleMember),
        ...(me && round.scores[me.id] !== undefined ? { myScore: round.scores[me.id] } : {}),
        ...(round.status === 'revealed'
          ? {
              ratings: Object.entries(round.scores)
                .filter(([id]) => visibleMember(id))
                .map(([memberId, score]) => ({
                  memberId,
                  score,
                })),
            }
          : {}),
      })),
      // Legacy GPS routes must not be returned to members or view-only links.
      routes: state.metadata.routes
        .filter(
          (route) => !hasGpsRouteEndpoint(route.plan) && visibleMember(route.createdByMemberId),
        )
        .map((route) => ({
          ...route,
          name: visibleSharedText(route.name),
          plan: publicSavedPlan(route.plan),
        })),
    },
  };
}
function requireMember(state: InternalState, memberHash: string) {
  const member = memberForHash(state, memberHash);
  if (!member || member.suspended)
    throw new QueueError(403, 'This group membership is unavailable.');
  return member;
}
function requireAdmin(state: InternalState, adminHash: string, memberHash = '') {
  if (
    (!adminHash || adminHash !== state.group.adminHash) &&
    memberForHash(state, memberHash)?.id !== state.metadata.adminMemberId
  )
    throw new QueueError(403, 'Only the queue creator can do this');
}
export class SharedQueue {
  constructor(private ctx: QueryCtx | MutationCtx) {}
  private get writer(): MutationCtx {
    if (!('scheduler' in this.ctx)) throw new Error('A mutation is required');
    return this.ctx;
  }
  async create(name?: unknown) {
    const creatorName = cleanName(name, 'Group member');
    const token = randomToken(),
      adminToken = randomToken(),
      memberToken = randomToken(),
      id = await digest(token),
      memberId = crypto.randomUUID(),
      now = new Date().toISOString(),
      metadata: Metadata = {
        members: [{ id: memberId, name: creatorName, tokenHash: await digest(memberToken) }],
        adminMemberId: memberId,
        rounds: [],
        routes: [],
      };
    const groupId = await this.writer.db.insert('groups', {
      key: id,
      revision: 0,
      adminHash: await digest(adminToken),
      metadata: clean({ adminMemberId: memberId }),
      createdAt: now,
      updatedAt: now,
    });
    await this.writer.db.insert('members', {
      groupId,
      key: memberId,
      value: clean(metadata.members[0]),
    });
    const state = await this.load(id);
    return {
      token,
      adminToken,
      memberToken,
      memberId,
      adminMemberId: memberId,
      snapshot: await this.snapshot(state, await digest(memberToken)),
    };
  }
  private async load(
    id: string,
    tables: readonly RecordTable[] = RECORD_TABLES,
  ): Promise<InternalState> {
    const group = await this.ctx.db
      .query('groups')
      .withIndex('key', (q) => q.eq('key', id))
      .unique();
    if (!group) throw new QueueError(404, 'Queue not found');
    const records: InternalState['records'] = {};
    const values: Record<RecordTable, any[]> = {
      members: [],
      items: [],
      rounds: [],
      routes: [],
      notifications: [],
    };
    await Promise.all(
      tables.map(async (table) => {
        const rows = await this.ctx.db
          .query(table)
          .withIndex('groupKey', (q) => q.eq('groupId', group._id))
          .collect();
        rows.sort((a, b) => a._creationTime - b._creationTime || a._id.localeCompare(b._id));
        records[table] = rows;
        values[table] = rows.map((row) => clean(row.value));
      }),
    );
    return {
      group,
      records,
      metadata: {
        ...clean(group.metadata),
        members: values.members,
        rounds: values.rounds,
        routes: values.routes,
        notifications: values.notifications,
      } as Metadata,
      items: values.items as SharedItem[],
    };
  }
  async resolveId(token: string) {
    if (VIEW_TOKEN.test(token)) return token.split('.')[1];
    if (!EDIT_TOKEN.test(token)) throw new QueueError(401, 'Invite required');
    return digest(token);
  }
  private async snapshot(
    state: InternalState,
    memberHash: string,
    access: 'edit' | 'view' = 'edit',
  ) {
    const me = access === 'edit' ? memberForHash(state, memberHash) : undefined;
    const accepted = me
      ? await this.ctx.db
          .query('operations')
          .withIndex('member', (q) => q.eq('groupId', state.group._id).eq('memberId', me.id))
          .order('desc')
          .take(100)
      : [];
    return clean({
      ...project(state, memberHash, access),
      acceptedOperationIds: accepted.map((op) => op.key),
    });
  }
  async get(token: string, auth: QueueHeaders = {}) {
    const state = await this.load(await this.resolveId(token)),
      view = VIEW_TOKEN.test(token);
    if (
      view &&
      (!state.metadata.viewTokenHash || state.metadata.viewTokenHash !== (await digest(token)))
    )
      throw new QueueError(403, 'This view invite is no longer valid');
    const memberHash = view ? '' : await digest(auth.memberToken);
    if (auth.memberToken && !view) requireMember(state, memberHash);
    return this.snapshot(state, memberHash, view ? 'view' : 'edit');
  }
  private async mutate(
    token: string,
    auth: QueueHeaders,
    tables: readonly RecordTable[],
    change: (
      state: InternalState,
      memberHash: string,
      adminHash: string,
    ) => Promise<{
      operations?: QueueOperation[];
      count?: number;
      notification?: StoredNotification;
    } | void>,
  ) {
    assertEditable(token);
    const memberHash = await digest(auth.memberToken),
      adminHash = await digest(auth.adminToken);
    const state = await this.load(await this.resolveId(token), tables);
    if (auth.memberToken) requireMember(state, memberHash);
    const result = (await change(state, memberHash, adminHash)) || {};
    return this.commit(state, tables, result, memberHash);
  }
  private async commit(
    state: InternalState,
    tables: readonly RecordTable[],
    result: { operations?: QueueOperation[]; count?: number; notification?: StoredNotification },
    memberHash = '',
  ) {
    const count = result.count ?? 1;
    if (!count) return { revision: state.group.revision };
    const { members, rounds, routes, notifications = [], ...metadata } = state.metadata;
    // Convex retries the complete mutation on conflicts. Every record and any
    // scheduled delivery commits atomically with the group revision.
    await this.writer.db.patch(state.group._id, {
      revision: state.group.revision + count,
      metadata: clean(metadata),
      updatedAt: new Date().toISOString(),
    });
    const valuesByTable = { members, rounds, routes, notifications, items: state.items };
    for (const table of tables) {
      const values = valuesByTable[table];
      const existing = state.records[table] ?? [];
      const byKey = new Map(existing.map((row) => [row.key, row]));
      const wanted = new Set(values.map((value) => value.id));
      for (const row of existing) if (!wanted.has(row.key)) await this.writer.db.delete(row._id);
      for (const value of values) {
        const previous = byKey.get(value.id),
          next = clean(value);
        if (previous) {
          if (JSON.stringify(previous.value) !== JSON.stringify(next))
            await this.writer.db.patch(previous._id, { value: next });
        } else
          await this.writer.db.insert(table, {
            groupId: state.group._id,
            key: value.id,
            value: next,
          });
      }
    }
    for (const operation of result.operations || [])
      await this.writer.db.insert('operations', {
        groupId: state.group._id,
        key: operation.id,
        memberId: memberForHash(state, memberHash)?.id || '',
      });
    if (result.notification) await this.enqueuePush(state, result.notification);
    state.group.revision += count;
    return { revision: state.group.revision };
  }
  private async enqueuePush(state: InternalState, event: StoredNotification) {
    const subscriptions = await this.writer.db
      .query('pushSubscriptions')
      .withIndex('member', (q) => q.eq('groupId', state.group._id))
      .collect();
    for (const subscription of subscriptions) {
      if (!event.recipientIds.includes(subscription.memberId)) continue;
      const id = await this.writer.db.insert('pushDeliveries', {
        groupId: state.group._id,
        memberId: subscription.memberId,
        token: subscription.token,
        language: subscription.language,
        event: clean(event),
        groupKey: state.group.key,
        attempts: 0,
        nextAttemptAt: Date.now(),
        expiresAt: Date.now() + 3600000,
      });
      const scheduledJob = await this.writer.scheduler.runAfter(0, internal.pushDelivery.deliver, {
        id,
      });
      await this.writer.db.patch(id, { scheduledJob });
    }
  }
  async apply(token: string, operations: unknown, auth: QueueHeaders = {}) {
    assertEditable(token);
    const changes: QueueOperation[] = parseInput(operationsSchema, operations);
    return this.mutate(token, auth, ['members', 'items'], async (state, memberHash) => {
      const member = requireMember(state, memberHash);
      const requested = changes,
        already = await Promise.all(
          requested.map((op) =>
            this.ctx.db
              .query('operations')
              .withIndex('groupKey', (q) => q.eq('groupId', state.group._id).eq('key', op.id))
              .unique(),
          ),
        ),
        seen = new Set(already.filter((row) => row !== null).map((row) => row.key)),
        fresh = requested.filter((o) => {
          if (seen.has(o.id)) return false;
          seen.add(o.id);
          return true;
        });
      if (!fresh.length) return { count: 0 };
      for (const op of fresh) {
        if (op.type === 'drink' && (!member || op.memberId !== member.id))
          throw new QueueError(403, 'You can only change your own beer count.');
        if (
          op.type === 'add' &&
          op.item?.beerCounts &&
          Object.keys(op.item.beerCounts).some((id) => id !== member?.id)
        )
          throw new QueueError(403, 'You can only add your own beer counts.');
      }
      const merged = applyOperations(
        { revision: state.group.revision, items: state.items } as QueueSnapshot,
        fresh,
      );
      for (const op of fresh) {
        const target = merged.items.find((item) => item.id === op.itemId);
        if (!target) continue;
        if (op.type === 'add' && !state.items.some((item) => item.id === op.itemId)) {
          target.createdByMemberId = member.id;
          target.noteByMemberId = member.id;
        }
        if (op.type === 'patch' && op.patch?.note !== undefined) target.noteByMemberId = member.id;
      }
      if (merged.items.length > 300)
        throw new QueueError(
          400,
          'This queue has reached its 300-item limit. Start a new evening.',
        );
      state.items = merged.items;
      return { operations: fresh, count: fresh.length };
    });
  }
  async member(token: string, data: unknown, auth: QueueHeaders = {}) {
    assertEditable(token);
    const input = parseInput(memberSchema, data);
    const name = input.name ?? 'Friend',
      newToken = auth.memberToken || randomToken(),
      memberHash = await digest(newToken),
      newId = crypto.randomUUID();
    let memberId = '';
    await this.mutate(token, auth, ['members'], async (state) => {
      const existing = memberForHash(state, memberHash);
      if (existing) {
        existing.name = name;
        memberId = existing.id;
      } else {
        if (auth.memberToken) throw new QueueError(403, 'Member identity not recognized');
        if (state.metadata.members.length >= 50)
          throw new QueueError(400, 'This queue already has50 members');
        state.metadata.members.push({ id: newId, name, tokenHash: memberHash });
        if (state.metadata.paymentRounds)
          state.metadata.paymentRounds = includeRoundMembers(
            state.metadata.paymentRounds,
            state.metadata.members.map((x) => x.id),
          );
        memberId = newId;
      }
    });
    return {
      memberToken: newToken,
      memberId,
      snapshot: await this.get(token, { memberToken: newToken }),
    };
  }
  async paymentRounds(token: string, data: unknown, auth: QueueHeaders = {}) {
    return this.mutate(token, auth, ['members'], async (state, memberHash) => {
      requireMember(state, memberHash);
      const input = parseInput(paymentSchema, data);
      try {
        if (input.action === 'start') {
          if (state.metadata.paymentRounds) return { count: 0 };
          state.metadata.paymentRounds = startRoundPayments(
            state.metadata.members.map((x) => x.id),
            () => crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296,
          );
        } else {
          const current = state.metadata.paymentRounds;
          if (!current) throw new RoundPaymentError(400, 'Start the round order first.');
          const next = updateRoundPayments(current, input);
          if (next === current) return { count: 0 };
          state.metadata.paymentRounds = next;
        }
      } catch (error) {
        if (error instanceof RoundPaymentError) throw new QueueError(error.status, error.message);
        throw error;
      }
    });
  }
  async ratings(token: string, data: unknown, auth: QueueHeaders = {}) {
    return this.mutate(token, auth, ['members', 'rounds'], async (state, memberHash, adminHash) => {
      const input = parseInput(ratingSchema, data);
      if (input.action === 'start') {
        requireAdmin(state, adminHash, memberHash);
        if (state.metadata.rounds.length >= 30)
          throw new QueueError(400, 'Rating-round limit reached');
        const round: RatingRound = {
          id: crypto.randomUUID(),
          venueId: input.venueId,
          venueName: input.venueName,
          status: 'voting',
          eligibleMemberIds: state.metadata.members.map((x) => x.id),
          scores: {},
        };
        state.metadata.rounds.push(round);
        state.metadata.currentRoundId = round.id;
        return;
      }
      const round = state.metadata.rounds.find((x) => x.id === input.roundId);
      if (!round) throw new QueueError(404, 'Rating round not found');
      if (input.action === 'reveal') {
        requireAdmin(state, adminHash, memberHash);
        round.status = 'revealed';
        return;
      }
      const me = requireMember(state, memberHash);
      if (round.status === 'revealed') throw new QueueError(409, 'This round is already revealed');
      if (!round.eligibleMemberIds.includes(me.id))
        throw new QueueError(403, 'You joined after this round started. Vote in the next round.');
      round.scores[me.id] = input.score;
      if (round.eligibleMemberIds.every((id) => round.scores[id] !== undefined))
        round.status = 'revealed';
    });
  }
  async routes(token: string, data: unknown, auth: QueueHeaders = {}) {
    return this.mutate(token, auth, ['members', 'routes'], async (state, memberHash) => {
      const member = requireMember(state, memberHash);
      const input = parseInput(routeSchema, data);
      if (input.action === 'remove') {
        state.metadata.routes = state.metadata.routes.filter((x) => x.id !== input.id);
        return;
      }
      if (hasGpsRouteEndpoint(input.plan)) throw new QueueError(400, GPS_ROUTE_SHARING_ERROR);
      const existing = state.metadata.routes.find((x) => x.id === input.id);
      if (!existing && state.metadata.routes.length >= 20)
        throw new QueueError(400, 'This queue can save up to20 routes');
      const route: SavedRoute = {
        id: input.id,
        name: input.name,
        plan: input.plan as unknown as RoutePlan,
        createdAt: existing?.createdAt || new Date().toISOString(),
        createdByMemberId: member.id,
      };
      state.metadata.routes = [...state.metadata.routes.filter((x) => x.id !== input.id), route];
    });
  }
  async viewShare(token: string, auth: QueueHeaders = {}) {
    assertEditable(token);
    const id = await this.resolveId(token),
      secretBytes = new Uint8Array(
        await crypto.subtle.digest(
          'SHA-256',
          new TextEncoder().encode('gaute:view-invite:v1:' + token),
        ),
      ),
      secret = btoa(String.fromCharCode(...secretBytes))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
    const viewToken = 'view.' + id + '.' + secret,
      viewTokenHash = await digest(viewToken);
    await this.mutate(token, auth, ['members'], async (state, memberHash) => {
      requireMember(state, memberHash);
      if (state.metadata.viewTokenHash === viewTokenHash) return { count: 0 };
      state.metadata.viewTokenHash = viewTokenHash;
    });
    return { viewToken };
  }
  async safety(token: string, data: unknown, auth: QueueHeaders = {}) {
    const input = parseInput(
      v.variant('action', [
        v.object({
          action: v.literal('report'),
          target: v.picklist(['member', 'route', 'item', 'group']),
          targetId: v.pipe(v.string(), v.maxLength(160)),
          reason: v.picklist(['abuse', 'sexual', 'hate', 'spam', 'other']),
          details: v.optional(v.pipe(v.string(), v.maxLength(1000))),
        }),
        v.object({
          action: v.picklist(['block', 'unblock', 'remove-member']),
          memberId: v.pipe(v.string(), v.nonEmpty(), v.maxLength(160)),
        }),
      ]),
      data,
    );
    if (input.action === 'report') return this.report(token, input, auth);
    return this.mutate(token, auth, RECORD_TABLES, async (state, memberHash, adminHash) => {
      const me = requireMember(state, memberHash);
      if (input.memberId === me.id) throw new QueueError(400, 'You cannot block yourself.');
      if (input.action === 'remove-member') {
        requireAdmin(state, adminHash, memberHash);
        await this.suspendMember(state, input.memberId);
      } else if (input.action === 'block') {
        if (!state.metadata.members.some((m) => m.id === input.memberId && !m.suspended))
          throw new QueueError(404, 'Member not found');
        me.blockedMemberIds = [...new Set([...(me.blockedMemberIds || []), input.memberId])];
        await this.removePushDeliveries(
          state,
          (job) =>
            (job.memberId === me.id && job.event.memberId === input.memberId) ||
            (job.memberId === input.memberId && job.event.memberId === me.id),
        );
      } else
        me.blockedMemberIds = (me.blockedMemberIds || []).filter((id) => id !== input.memberId);
    });
  }
  private async report(token: string, input: ContentReport, auth: QueueHeaders) {
    // View-only invite holders can report content without creating a membership.
    await this.get(token, auth);
    const state = await this.load(await this.resolveId(token));
    const member =
      auth.memberToken && !VIEW_TOKEN.test(token)
        ? requireMember(state, await digest(auth.memberToken))
        : undefined;
    const reporterHash = await digest(member ? auth.memberToken : token);
    const recent = await this.writer.db
      .query('contentReports')
      .withIndex('group', (q) =>
        q.eq('groupId', state.group._id).gt('createdAt', Date.now() - 86400000),
      )
      .collect();
    if (recent.filter((r) => r.reporterHash === reporterHash).length >= 10)
      throw new QueueError(429, 'Report limit reached. Contact support for urgent concerns.');
    const target =
      input.target === 'member'
        ? state.metadata.members.find((m) => m.id === input.targetId)
        : input.target === 'route'
          ? state.metadata.routes.find((r) => r.id === input.targetId)
          : input.target === 'item'
            ? state.items.find((i) => i.id === input.targetId && !i.deleted)
            : { name: 'Group content' };
    if (!target) throw new QueueError(404, 'Reported content not found');
    // Keep bounded evidence, never tokens, IP addresses or the complete group.
    const evidence =
      input.target === 'member'
        ? (target as Member).name
        : input.target === 'route'
          ? (target as SavedRoute).name
          : input.target === 'item'
            ? [
                (target as SharedItem).venue,
                (target as SharedItem).beer,
                (target as SharedItem).note,
              ].join('\n')
            : 'Group content';
    const id = await this.writer.db.insert(
      'contentReports',
      clean({
        groupId: state.group._id,
        reporterId: member?.id,
        reporterHash,
        target: input.target,
        targetId: input.target === 'group' ? '' : input.targetId,
        reason: input.reason,
        details: input.details || '',
        evidence: evidence.slice(0, 6000),
        status: 'open',
        createdAt: Date.now(),
      }),
    );
    return { reportId: id };
  }
  private async removePushDeliveries(
    state: InternalState,
    match: (job: Doc<'pushDeliveries'>) => boolean,
  ) {
    const deliveries = await this.writer.db
      .query('pushDeliveries')
      .withIndex('group', (q) => q.eq('groupId', state.group._id))
      .collect();
    for (const delivery of deliveries)
      if (match(delivery)) await this.writer.db.delete(delivery._id);
  }
  private async suspendMember(state: InternalState, memberId: string) {
    const member = state.metadata.members.find((m) => m.id === memberId);
    if (!member) throw new QueueError(404, 'Member not found');
    member.suspended = true;
    delete state.metadata.paymentRounds;
    delete member.checkedInVenueId;
    delete member.checkedInVenueName;
    delete member.checkedInAt;
    delete member.travel;
    await this.removeMemberPush(state, memberId);
    if (state.metadata.adminMemberId === memberId) {
      state.metadata.adminMemberId =
        state.metadata.members.find((m) => m.id !== memberId && !m.suspended)?.id || '';
      await this.writer.db.patch(state.group._id, { adminHash: '' });
    }
  }
  private async removeMemberPush(state: InternalState, memberId: string) {
    const subscriptions = await this.writer.db
      .query('pushSubscriptions')
      .withIndex('member', (q) => q.eq('groupId', state.group._id).eq('memberId', memberId))
      .collect();
    for (const subscription of subscriptions) await this.writer.db.delete(subscription._id);
    await this.removePushDeliveries(
      state,
      (job) => job.memberId === memberId || job.event.memberId === memberId,
    );
  }
  async deleteMembership(token: string, auth: QueueHeaders = {}) {
    assertEditable(token);
    if (!auth.memberToken) throw new QueueError(403, 'Member identity required');
    let state: InternalState;
    try {
      state = await this.load(await this.resolveId(token));
    } catch (error) {
      if (error instanceof QueueError && error.status === 404) return { deleted: true };
      throw error;
    }
    const hash = await digest(auth.memberToken),
      member = memberForHash(state, hash);
    // A retry after a lost successful response is safe and idempotent.
    if (!member) return { deleted: true };
    const id = member.id;
    const authoredItemIds = new Set(
      state.items
        .filter((item) => item.createdByMemberId === id || item.noteByMemberId === id)
        .map((item) => item.id),
    );
    const authoredRouteIds = new Set(
      state.metadata.routes
        .filter((route) => route.createdByMemberId === id)
        .map((route) => route.id),
    );
    await this.removeMemberPush(state, id);
    const operations = await this.writer.db
      .query('operations')
      .withIndex('member', (q) => q.eq('groupId', state.group._id).eq('memberId', id))
      .collect();
    for (const operation of operations) await this.writer.db.delete(operation._id);
    const reports = await this.writer.db
      .query('contentReports')
      .withIndex('group', (q) => q.eq('groupId', state.group._id))
      .collect();
    const relatedReport = (report: Doc<'contentReports'>) =>
      report.reporterId === id ||
      (report.target === 'member' && report.targetId === id) ||
      (report.target === 'route' && authoredRouteIds.has(report.targetId)) ||
      (report.target === 'item' && authoredItemIds.has(report.targetId));
    for (const report of reports)
      if (relatedReport(report)) await this.writer.db.delete(report._id);
    state.metadata.members = state.metadata.members
      .filter((m) => m.id !== id)
      .map((m) => ({
        ...m,
        blockedMemberIds: m.blockedMemberIds?.filter((blockedId) => blockedId !== id),
      }));
    state.items = state.items
      .filter((item) => item.createdByMemberId !== id)
      .map((item) => {
        const counts = { ...item.beerCounts };
        delete counts[id];
        return {
          ...item,
          beerCounts: counts,
          ...(item.noteByMemberId === id ? { note: '', noteByMemberId: undefined } : {}),
        };
      });
    state.metadata.routes = state.metadata.routes.filter((route) => route.createdByMemberId !== id);
    state.metadata.notifications = (state.metadata.notifications || [])
      .filter((event) => event.memberId !== id)
      .map((event) => ({
        ...event,
        recipientIds: event.recipientIds.filter((recipient) => recipient !== id),
      }));
    for (const round of state.metadata.rounds) {
      delete round.scores[id];
      round.eligibleMemberIds = round.eligibleMemberIds.filter((memberId) => memberId !== id);
      if (round.eligibleMemberIds.every((memberId) => round.scores[memberId] !== undefined))
        round.status = 'revealed';
    }
    // Reset the rotation rather than retaining a deleted identity in its history.
    delete state.metadata.paymentRounds;
    if (state.metadata.adminMemberId === id) {
      state.metadata.adminMemberId = state.metadata.members.find((m) => !m.suspended)?.id || '';
      await this.writer.db.patch(state.group._id, { adminHash: '' });
    }
    if (!state.metadata.members.length) {
      for (const table of RECORD_TABLES)
        for (const row of state.records[table] || []) await this.writer.db.delete(row._id);
      for (const operation of await this.writer.db
        .query('operations')
        .withIndex('groupKey', (q) => q.eq('groupId', state.group._id))
        .collect())
        await this.writer.db.delete(operation._id);
      for (const report of reports)
        if (!relatedReport(report)) await this.writer.db.delete(report._id);
      await this.writer.db.delete(state.group._id);
    } else await this.commit(state, RECORD_TABLES, {});
    return { deleted: true };
  }
  // Called only by an internal Convex mutation, never by the public group API.
  async resolveReport(
    reportId: Doc<'contentReports'>['_id'],
    resolution: 'dismiss' | 'remove' | 'suspend',
  ) {
    const report = await this.writer.db.get(reportId);
    if (!report || report.status !== 'open') throw new QueueError(404, 'Open report not found');
    const group = await this.writer.db.get(report.groupId);
    if (group && resolution !== 'dismiss') {
      const state = await this.load(group.key);
      if (report.target === 'member') {
        if (state.metadata.members.some((m) => m.id === report.targetId)) {
          await this.suspendMember(state, report.targetId);
        }
      } else if (report.target === 'route')
        state.metadata.routes = state.metadata.routes.filter((r) => r.id !== report.targetId);
      else if (report.target === 'item')
        state.items = state.items.filter((i) => i.id !== report.targetId);
      else
        throw new QueueError(
          400,
          'Report a specific member or item before removing group content.',
        );
      await this.commit(state, RECORD_TABLES, {});
    }
    await this.writer.db.patch(reportId, {
      status: 'resolved',
      resolution,
      resolvedAt: Date.now(),
    });
  }
  private activeMember(state: InternalState, hash: string) {
    const member = requireMember(state, hash);
    if (!state.metadata.members.some((m) => m.id === member.id))
      throw new QueueError(403, 'Rejoin this group first');
    return member;
  }
  private publishedVenue(venueId: string) {
    return this.ctx.db
      .query('venues')
      .withIndex('key', (q) => q.eq('key', venueId))
      .unique();
  }
  private addNotification(
    state: InternalState,
    member: Member,
    kind: GroupNotification['kind'],
    venueId: string,
    venueName: string,
  ): StoredNotification {
    const notification: StoredNotification = {
      id: crypto.randomUUID(),
      revision: state.group.revision + 1,
      kind,
      memberId: member.id,
      memberName: member.name,
      venueId,
      venueName,
      createdAt: new Date().toISOString(),
      recipientIds: state.metadata.members
        .filter(
          (m) =>
            m.id !== member.id &&
            !m.suspended &&
            !m.blockedMemberIds?.includes(member.id) &&
            !member.blockedMemberIds?.includes(m.id),
        )
        .map((m) => m.id),
    };
    state.metadata.notifications = [...(state.metadata.notifications || []), notification].slice(
      -50,
    );
    return notification;
  }
  async comeHere(token: string, auth: QueueHeaders = {}) {
    return this.mutate(token, auth, ['members', 'notifications'], async (state, hash) => {
      const member = this.activeMember(state, hash),
        now = Date.now();
      if (!member.checkedInVenueId || !member.checkedInVenueName)
        throw new QueueError(400, 'Check in at a bar before inviting your group.');
      if (state.metadata.members.length < 2)
        throw new QueueError(400, 'Invite a friend to the group first.');
      if (now - (member.lastInviteAt || 0) < 60000)
        throw new QueueError(429, 'Wait a minute before inviting your group again.');
      const venue = await this.publishedVenue(member.checkedInVenueId);
      if (venue) member.checkedInVenueName = venue.name;
      member.lastInviteAt = now;
      return {
        notification: this.addNotification(
          state,
          member,
          'come-here',
          member.checkedInVenueId,
          member.checkedInVenueName,
        ),
      };
    });
  }
  async notifications(token: string, data: unknown, auth: QueueHeaders = {}) {
    return this.mutate(token, auth, ['members'], async (state, hash) => {
      const member = this.activeMember(state, hash);
      const input = parseInput(notificationSchema, data);
      if (input.action === 'read') {
        if (input.revision > state.group.revision)
          throw new QueueError(400, 'Invalid notification revision');
        const revision = Math.max(member.notificationsReadRevision || 0, input.revision);
        if (revision === member.notificationsReadRevision) return { count: 0 };
        member.notificationsReadRevision = revision;
        return;
      }
      const subscriptions = await this.writer.db
        .query('pushSubscriptions')
        .withIndex('member', (q) => q.eq('groupId', state.group._id).eq('memberId', member.id))
        .collect();
      const existing = subscriptions.find((s) => s.token === input.pushToken);
      if (input.action === 'unsubscribe') {
        if (existing) await this.writer.db.delete(existing._id);
      } else {
        const value = { language: input.language === 'nb' ? 'nb' : 'en', updatedAt: Date.now() };
        if (existing) await this.writer.db.patch(existing._id, value);
        else
          await this.writer.db.insert('pushSubscriptions', {
            groupId: state.group._id,
            memberId: member.id,
            token: input.pushToken,
            ...value,
          });
        for (const older of subscriptions
          .filter((s) => s.token !== input.pushToken)
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(4))
          await this.writer.db.delete(older._id);
      }
    });
  }

  async presence(token: string, data: unknown, auth: QueueHeaders = {}) {
    return this.mutate(
      token,
      auth,
      ['members', 'items', 'notifications'],
      async (state, memberHash) => {
        const member = this.activeMember(state, memberHash);
        const input = parseInput(presenceSchema, data);
        const personal = input.scope === 'member',
          travel = input.scope === 'travel';
        if (input.scope === 'journey') {
          const action = input.action;
          if (action === 'cancel') {
            if (member.travel?.venueId === state.metadata.travel?.venueId) delete member.travel;
            delete state.metadata.travel;
            return;
          }
          const venueId = input.venueId;
          const entries = state.items.filter((x) => !x.deleted && x.venueId === venueId);
          if (!entries.length) throw new QueueError(400, 'Choose a pub in tonight’s plan');
          const known = await this.publishedVenue(venueId);
          const name = known?.name || entries[0].venue,
            now = Date.now();
          if (action === 'travel') {
            const minutes = input.etaMinutes;
            state.metadata.travel = {
              venueId,
              venueName: name,
              startedAt:
                state.metadata.travel?.venueId === venueId
                  ? state.metadata.travel.startedAt
                  : new Date(now).toISOString(),
              arrivesAt: new Date(now + minutes * 60000).toISOString(),
            };
            member.travel = { ...state.metadata.travel };
            delete member.checkedInVenueId;
            delete member.checkedInVenueName;
            delete member.checkedInAt;
            return;
          }
          if (state.metadata.travel && state.metadata.travel.venueId !== venueId)
            throw new QueueError(409, 'The group destination changed. Refresh and try again.');
          const previous = state.metadata.currentVenueId;
          const operations: QueueOperation[] = [];
          for (const entry of state.items) {
            if (entry.deleted) continue;
            const done =
              entry.venueId === venueId
                ? false
                : entry.venueId === previous && previous !== venueId
                  ? true
                  : entry.done;
            if (done !== entry.done) {
              entry.done = done;
              operations.push({
                id: crypto.randomUUID(),
                itemId: entry.id,
                type: 'patch',
                patch: { done },
              });
            }
          }
          state.metadata.currentVenueId = venueId;
          state.metadata.currentVenueName = name;
          delete state.metadata.travel;
          const changed = member.checkedInVenueId !== venueId || !!member.travel;
          delete member.travel;
          member.checkedInVenueId = venueId;
          member.checkedInVenueName = name;
          member.checkedInAt = new Date(now).toISOString();
          return {
            operations,
            ...(changed
              ? { notification: this.addNotification(state, member, 'check-in', venueId, name) }
              : {}),
          };
        }

        const venueId = input.venueId;
        if (venueId === null) {
          if (travel) {
            delete member.travel;
          } else if (personal) {
            delete member.checkedInVenueId;
            delete member.checkedInVenueName;
            delete member.checkedInAt;
            delete member.travel;
          } else {
            delete state.metadata.currentVenueId;
            delete state.metadata.currentVenueName;
            delete state.metadata.travel;
          }
          return;
        }
        const known = await this.publishedVenue(venueId);
        const item = known
          ? { venueId: known.key, venue: known.name }
          : state.items.find((x) => !x.deleted && x.venueId === venueId);
        if (!item) throw new QueueError(400, 'Choose a venue from the directory or plan');
        if (travel) {
          const minutes = input.etaMinutes;
          const now = Date.now();
          member.travel = {
            venueId: item.venueId,
            venueName: item.venue,
            startedAt:
              member.travel?.venueId === item.venueId
                ? member.travel.startedAt
                : new Date(now).toISOString(),
            arrivesAt: new Date(now + minutes * 60000).toISOString(),
          };
          delete member.checkedInVenueId;
          delete member.checkedInVenueName;
          delete member.checkedInAt;
          return;
        }
        if (personal && member.checkedInVenueId === item.venueId && !member.travel) {
          if (member.checkedInVenueName === item.venue) return { count: 0 };
          member.checkedInVenueName = item.venue;
          return;
        }
        if (personal) {
          delete member.travel;
          member.checkedInVenueId = item.venueId;
          member.checkedInVenueName = item.venue;
          member.checkedInAt = new Date().toISOString();
        } else {
          state.metadata.currentVenueId = item.venueId;
          state.metadata.currentVenueName = item.venue;
          delete state.metadata.travel;
        }
        if (personal)
          return {
            notification: this.addNotification(state, member, 'check-in', item.venueId, item.venue),
          };
      },
    );
  }
}

function clean<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
