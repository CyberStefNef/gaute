import type { MutationCtx, QueryCtx } from './_generated/server';
import { internal } from './_generated/api';
import type { RoutePlan } from '../src/lib/routes';
import { GPS_ROUTE_SHARING_ERROR, hasGpsRouteEndpoint } from '../src/lib/route-privacy';
import type { Doc, Id } from './_generated/dataModel';
import * as v from 'valibot';
import { QueueError } from './error';
import {
  parseInput,
  nameSchema,
  creationPreparationSchema,
  memberSchema,
  operationSchema,
  operationsSchema,
  normalizeStoredItem,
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
  type PushConsent,
} from '../src/lib/shared-protocol';
import {
  startRoundPayments,
  includeRoundMembers,
  updateRoundPayments,
  RoundPaymentError,
  type RoundPayments,
} from '../src/lib/round-payments';
import { conditionLabel } from '../src/lib/copy';
import {
  canonicalActionInput,
  presenceActionState,
  ratingActionState,
  ratingStartActionState,
  invitationActionState,
} from '../src/lib/online-action';
import { publicPlannedBeer, publicSavedPlan } from '../src/lib/public-prices';
import { groupPrivacyPolicy, stampGroupPublication } from './groupPrivacyPolicy';
import { resolveSocialNight } from '../src/lib/social-night';
import { sharingEnabled } from './sharingPolicy';
import { visibleSharedText } from '../src/lib/content-safety';
import { advanceLiveStatus } from './personLiveStatus';
export type QueueHeaders = {
  eveningRevision?: number;
  participationRevision?: number;
  manageEvening?: boolean;
  memberToken?: string;
  adminToken?: string;
  // Internal authority only: public groups.* validators never accept this field.
  socialActor?: {
    personId: Id<'people'>;
    privacyRevision: number;
    exceptionConfirmed: boolean;
    reviewChanges?: boolean;
    timeZone: string;
  };
  viewerPerson?: Id<'people'>;
};
type Member = {
  leftTonight?: boolean;
  participationRevision?: number;
  id: string;
  name: string;
  tokenHash: string;
  presenceVersion?: number;
  pushConsent?: PushConsent;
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
  status: 'voting' | 'revealed' | 'closed';
  eligibleMemberIds: string[];
  scores: Record<string, number>;
  scoreVersions?: Record<string, number>;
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
  nameMemberId?: string;
  name?: string;
  saved?: boolean;
  eveningRevision?: number;
  eveningClosedAt?: number;
  lastStartId?: string;
  journeyVersion?: number;
  planProgressVersion?: number;
  travel?: TravelStatus;
  notifications?: StoredNotification[];
  paymentRounds?: RoundPayments;
  members: Member[];
  adminMemberId: string;
  currentVenueId?: string;
  currentVenueName?: string;
  currentRoundId?: string;
  viewTokenHash?: string;
  joinSecret?: string;
  rounds: RatingRound[];
  routes: SavedRoute[];
  deletion?: {
    memberId: string;
    reportCursor: string | null;
    reportsDone: boolean;
    pushDone?: boolean;
    continuation?: string;
  };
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
const encodeToken = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const randomToken = () => encodeToken(crypto.getRandomValues(new Uint8Array(32)));
const joinSigningKey = (secret: string) =>
  crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
async function validJoinToken(token: string, groupKey: string, secret?: string) {
  if (!secret) return false;
  const match = /^join\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match) return false;
  const signature = Uint8Array.from(
    atob(match[2].replace(/-/g, '+').replace(/_/g, '/') + '='),
    (character) => character.charCodeAt(0),
  );
  if (encodeToken(signature) !== match[2]) return false;
  return crypto.subtle.verify(
    'HMAC',
    await joinSigningKey(secret),
    signature,
    new TextEncoder().encode(groupKey + '.' + match[1]),
  );
}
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
function project(
  state: InternalState,
  memberHash: string,
  access: 'view' | 'edit' = 'edit',
  privacy?: Awaited<ReturnType<typeof groupPrivacyPolicy>>,
) {
  const me = memberForHash(state, memberHash);
  const blocked = new Set([
    ...(me?.blockedMemberIds || []),
    ...state.metadata.members.filter((m) => m.suspended).map((m) => m.id),
  ]);
  const visibleMember = (id: string | undefined) =>
    !id || (!blocked.has(id) && (privacy?.identityVisible(id) ?? true));
  const visibleField = (id: string | undefined, cell: string) =>
    visibleMember(id) && (privacy?.field(id, cell) ?? true);
  // A block removes that member from the order; a privacy limit hides the whole round.
  const paymentLimited =
    state.metadata.paymentRounds?.order.some(
      (id) => visibleMember(id) && !visibleField(id, 'payment'),
    ) ?? false;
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
        createdByMemberId: visibleField(x.createdByMemberId, 'item:' + x.id + ':create')
          ? x.createdByMemberId
          : undefined,
        noteByMemberId: visibleField(x.noteByMemberId, 'item:' + x.id + ':note')
          ? x.noteByMemberId
          : undefined,
        venue: visibleSharedText(x.venue),
        beer: visibleSharedText(x.beer),
        note: visibleField(x.noteByMemberId, 'item:' + x.id + ':note')
          ? visibleSharedText(x.note, '')
          : '',
        beerCounts: Object.fromEntries(
          Object.entries(x.beerCounts || {})
            .filter(([id]) => visibleMember(id))
            .map(([id, value]) => [id, privacy?.count(id, x.id, value) ?? value])
            .filter(
              ([id, value]) =>
                Boolean(value) ||
                ((x.beerCounts?.[String(id)] ?? 0) === 0 && (privacy?.allowed(String(id)) ?? true)),
            ),
        ),
        displayCondition: conditionLabel(x.condition),
      })),
    metadata: {
      name:
        privacy?.global('group:name') === false ||
        (state.metadata.nameMemberId && !visibleMember(state.metadata.nameMemberId))
          ? undefined
          : state.metadata.name,
      saved: state.metadata.saved ?? false,
      eveningRevision: state.metadata.eveningRevision ?? 1,
      eveningClosedAt: state.metadata.eveningClosedAt,
      participationRevision: me?.participationRevision ?? 1,
      leftTonight: me?.leftTonight ?? false,
      journeyVersion: state.metadata.journeyVersion,
      planProgressVersion: state.metadata.planProgressVersion,
      travel: privacy?.global('group:travel') === false ? undefined : state.metadata.travel,
      notificationGroupId: state.group.key,
      notifications:
        access === 'edit' && me
          ? (state.metadata.notifications || [])
              .filter(
                (n) =>
                  n.recipientIds.includes(me.id) &&
                  visibleField(n.memberId, 'notification:' + n.id),
              )
              .map(({ recipientIds: _, ...event }) => ({
                ...event,
                memberName: visibleSharedText(event.memberName),
                venueName: visibleSharedText(event.venueName),
              }))
          : [],
      notificationsReadRevision: me?.notificationsReadRevision || 0,
      ...(me?.pushConsent ? { myPushConsent: me.pushConsent } : {}),
      paymentRounds:
        payments && paymentOrder.length && !paymentLimited
          ? {
              ...payments,
              order: paymentOrder,
              nextIndex: paymentOrder.indexOf(payments.order[payments.nextIndex]),
              counts: Object.fromEntries(
                Object.entries(payments.counts).filter(([id]) => visibleMember(id)),
              ),
              lastPayment:
                payments.lastPayment && visibleMember(payments.lastPayment.memberId)
                  ? payments.lastPayment
                  : undefined,
            }
          : undefined,
      ...(privacy?.links.size ? { privacyLimited: true, paymentsHidden: paymentLimited } : {}),
      blockedMemberIds: me?.blockedMemberIds || [],
      members: state.metadata.members
        .filter((m) => visibleMember(m.id))
        .map(
          ({
            id,
            name,
            presenceVersion,
            checkedInVenueId,
            checkedInVenueName,
            checkedInAt,
            travel,
            leftTonight,
          }) => ({
            leftTonight: id === me?.id || privacy?.allowed(id) !== false ? leftTonight : undefined,
            id,
            presenceVersion,
            name: visibleSharedText(name),
            checkedInVenueId: visibleField(id, 'member:presence') ? checkedInVenueId : undefined,
            checkedInVenueName: visibleField(id, 'member:presence')
              ? checkedInVenueName
              : undefined,
            checkedInAt: visibleField(id, 'member:presence') ? checkedInAt : undefined,
            travel: visibleField(id, 'member:travel') ? travel : undefined,
          }),
        ),
      adminMemberId: state.metadata.adminMemberId,
      currentVenueId:
        privacy?.global('group:venue') === false ? undefined : state.metadata.currentVenueId,
      currentVenueName:
        state.metadata.currentVenueId && privacy?.global('group:venue') !== false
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
        eligibleMemberIds: round.eligibleMemberIds.filter((id) =>
          visibleField(id, 'score:' + round.id),
        ),
        submittedMemberIds: Object.keys(round.scores).filter((id) =>
          visibleField(id, 'score:' + round.id),
        ),
        ...(me ? { myScoreVersion: round.scoreVersions?.[me.id] ?? 0 } : {}),
        ...(me && round.scores[me.id] !== undefined ? { myScore: round.scores[me.id] } : {}),
        ...(round.status === 'revealed'
          ? {
              ratings: Object.entries(round.scores)
                .filter(([id]) => visibleField(id, 'score:' + round.id))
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
          (route) =>
            !hasGpsRouteEndpoint(route.plan) &&
            visibleField(route.createdByMemberId, 'route:' + route.id),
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
  private assertEvening(state: InternalState, auth: QueueHeaders, member?: Member) {
    if (state.metadata.eveningClosedAt)
      throw new QueueError(409, 'Tonight has ended. Open Group to start another evening.');
    if (member?.leftTonight)
      throw new QueueError(409, 'You left tonight. Open Group to join again.');
    if (
      (auth.eveningRevision ?? 1) !== (state.metadata.eveningRevision ?? 1) ||
      (member && (auth.participationRevision ?? 1) !== (member.participationRevision ?? 1))
    )
      throw new QueueError(
        409,
        'These changes belong to an earlier evening. Review your pending edits in Group.',
      );
  }
  private async endMemberActivity(state: InternalState, member: Member) {
    const link = await this.ctx.db
      .query('personGroupLinks')
      .withIndex('groupMember', (q) => q.eq('groupId', state.group._id).eq('memberId', member.id))
      .unique();
    const person = link ? await this.ctx.db.get(link.personId) : null;
    if (link && person && person.deletedAt === undefined) {
      const mark = (link.publication ?? {}) as {
        fields?: Record<string, { liveStatusRevision?: number }>;
      };
      const groupRevision = Math.max(
        mark.fields?.['member:presence']?.liveStatusRevision ?? 0,
        mark.fields?.['member:travel']?.liveStatusRevision ?? 0,
      );
      if (groupRevision > 0 && groupRevision === person.liveStatusRevision) {
        const visits = await this.ctx.db
          .query('visits')
          .withIndex('ownerTime', (q) =>
            q.eq('ownerId', person._id).eq('occurredAt', person.liveStatusAt ?? 0),
          )
          .order('desc')
          .take(1);
        let changed = false;
        for (const visit of visits)
          if (visit.groupLinkId === link._id && visit.endedAt === undefined) {
            const endedAt = Date.now();
            await this.writer.db.patch(visit._id, { endedAt });
            const operation = await this.ctx.db
              .query('socialOperations')
              .withIndex('operation', (q) =>
                q.eq('ownerId', person._id).eq('operationId', visit.operationId),
              )
              .unique();
            if (operation) await this.writer.db.patch(operation._id, { endedAt });
            changed = true;
          }
        const advanced = await advanceLiveStatus(this.writer, person, Date.now());
        if (
          changed &&
          (advanced?.visitRevision ?? person.visitRevision ?? 0) === (person.visitRevision ?? 0)
        )
          await this.writer.db.patch(person._id, {
            visitRevision: (person.visitRevision ?? 0) + 1,
          });
      }
    }
    delete member.checkedInVenueId;
    delete member.checkedInVenueName;
    delete member.checkedInAt;
    delete member.travel;
    if (!member.leftTonight) member.participationRevision = (member.participationRevision ?? 1) + 1;
    member.leftTonight = true;
    const payments = state.metadata.paymentRounds;
    if (payments?.order.includes(member.id)) {
      const next = payments.order
        .slice(payments.nextIndex)
        .concat(payments.order.slice(0, payments.nextIndex))
        .find((id) => id !== member.id);
      const order = payments.order.filter((id) => id !== member.id);
      state.metadata.paymentRounds = {
        ...payments,
        order,
        nextIndex: Math.max(0, order.indexOf(next ?? '')),
        version: payments.version + 1,
        lastPayment: undefined,
      };
    }
  }
  async lifecycle(token: string, input: any, auth: QueueHeaders = {}) {
    assertEditable(token);
    if (
      !input ||
      !['save', 'end', 'leave', 'join', 'start'].includes(input.action) ||
      !Number.isSafeInteger(input.eveningRevision) ||
      input.eveningRevision < 1
    )
      throw new QueueError(400, 'Invalid group action.');
    if (input.action === 'save') {
      const name = cleanName(input.name);
      await this.mutate(
        token,
        { ...auth, manageEvening: true },
        ['members'],
        async (state, memberHash, adminHash) => {
          const me = requireMember(state, memberHash);
          requireAdmin(state, adminHash, memberHash);
          if (me.id !== state.metadata.adminMemberId)
            throw new QueueError(403, 'Only the group admin can save its name.');
          state.metadata.name = name;
          state.metadata.nameMemberId = me.id;
          state.metadata.saved = true;
        },
      );
      return this.get(token, auth);
    }
    const state = await this.load(await this.resolveId(token));
    const memberHash = await digest(auth.memberToken),
      me = requireMember(state, memberHash);
    const version = state.metadata.eveningRevision ?? 1;
    const personLink = await this.ctx.db
      .query('personGroupLinks')
      .withIndex('groupMember', (q) => q.eq('groupId', state.group._id).eq('memberId', me.id))
      .unique();
    if (personLink) {
      const owner = await this.ctx.db.get(personLink.personId);
      if (
        !owner ||
        owner.deletedAt !== undefined ||
        owner.mergingAt !== undefined ||
        (auth.socialActor && auth.socialActor.personId !== owner._id)
      )
        throw new QueueError(403, 'This group identity is unavailable.');
    }
    if (input.action === 'start' || input.action === 'end') {
      if (me.id !== state.metadata.adminMemberId)
        throw new QueueError(403, 'Only the group admin can end or start an evening.');
    }
    if (
      input.action === 'start' &&
      version === input.eveningRevision + 1 &&
      state.metadata.lastStartId === input.operationId
    )
      return this.get(token, auth);
    if (version !== input.eveningRevision)
      throw new QueueError(409, 'The evening changed. Refresh Group before continuing.');
    if (input.action === 'end') {
      if (state.metadata.eveningClosedAt) return this.get(token, auth);
      for (const member of state.metadata.members) await this.endMemberActivity(state, member);
      state.metadata.eveningClosedAt = Date.now();
      state.metadata.rounds = state.metadata.rounds.map((round) =>
        round.status === 'voting' ? { ...round, status: 'closed' as const } : round,
      );
      delete state.metadata.currentRoundId;
      delete state.metadata.currentVenueId;
      delete state.metadata.currentVenueName;
      delete state.metadata.travel;
    } else if (input.action === 'leave') {
      if (!me.leftTonight) {
        if ((auth.participationRevision ?? 1) !== (me.participationRevision ?? 1))
          throw new QueueError(409, 'Your participation changed. Refresh Group before leaving.');
        if (me.id === state.metadata.adminMemberId) {
          const candidates = state.metadata.members.filter(
            (member) => member.id !== me.id && !member.suspended && !member.leftTonight,
          );
          if (candidates.length || input.nextAdminMemberId !== undefined) {
            const next = candidates.find((member) => member.id === input.nextAdminMemberId);
            if (!next) throw new QueueError(409, 'Choose the next admin before leaving.');
            state.metadata.adminMemberId = next.id;
            // Authority follows the selected membership. Retire the old creator capability.
            await this.writer.db.patch(state.group._id, { adminHash: '' });
          }
        } else if (input.nextAdminMemberId !== undefined) {
          throw new QueueError(403, 'Only the group admin can choose the next admin.');
        }
        await this.endMemberActivity(state, me);
        await this.removeMemberPush(state, me.id);
      }
    } else if (input.action === 'join') {
      if (state.metadata.eveningClosedAt)
        throw new QueueError(409, 'Tonight has ended. Ask the admin to start another evening.');
      if (me.leftTonight) {
        if ((auth.participationRevision ?? 1) !== (me.participationRevision ?? 1))
          throw new QueueError(409, 'Your participation changed. Refresh Group before joining.');
        me.leftTonight = false;
        me.participationRevision = (me.participationRevision ?? 1) + 1;
        if (state.metadata.paymentRounds)
          state.metadata.paymentRounds = includeRoundMembers(state.metadata.paymentRounds, [me.id]);
      }
    } else {
      if (!state.metadata.eveningClosedAt)
        throw new QueueError(409, 'End the current evening before starting another.');
      if (typeof input.operationId !== 'string' || !/^[a-z0-9_-]{8,100}$/i.test(input.operationId))
        throw new QueueError(400, 'Choose a new evening operation.');
      state.metadata.eveningRevision = version + 1;
      state.metadata.lastStartId = input.operationId;
      delete state.metadata.eveningClosedAt;
      delete state.metadata.paymentRounds;
      delete state.metadata.currentRoundId;
      for (const member of state.metadata.members) {
        member.leftTonight = member.id !== me.id;
        member.participationRevision = (member.participationRevision ?? 1) + 1;
      }
      state.items = state.items.map((item) => ({ ...item, done: false, beerCounts: {} }));
      state.metadata.rounds = state.metadata.rounds.map((round) =>
        round.status === 'voting' ? { ...round, status: 'closed' as const } : round,
      );
      state.metadata.notifications = [];
    }
    await this.commit(state, RECORD_TABLES, {}, memberHash);
    return this.get(token, auth);
  }

  async prepareCreate() {
    const token = randomToken(),
      adminToken = randomToken(),
      memberToken = randomToken(),
      expiresAt = Date.now() + 86400000;
    await this.writer.db.insert('groupCreations', {
      key: await digest(token),
      adminHash: await digest(adminToken),
      memberHash: await digest(memberToken),
      status: 'pending',
      expiresAt,
    });
    return { token, adminToken, memberToken };
  }
  private async creationReceipt(key: string) {
    return this.ctx.db
      .query('groupCreations')
      .withIndex('key', (q) => q.eq('key', key))
      .unique();
  }
  private async revokeCreation(key: string, memberHash?: string) {
    const receipt = await this.creationReceipt(key);
    if (receipt && (!memberHash || receipt.memberHash === memberHash))
      await this.writer.db.delete(receipt._id);
  }
  async create(name?: unknown, preparation?: unknown) {
    const creatorName = cleanName(name, 'Group member');
    const credentials =
      preparation === undefined
        ? { token: randomToken(), adminToken: randomToken(), memberToken: randomToken() }
        : parseInput(creationPreparationSchema, preparation);
    const { token, adminToken, memberToken } = credentials,
      id = await digest(token),
      memberHash = await digest(memberToken),
      adminHash = await digest(adminToken);
    const receipt = preparation === undefined ? null : await this.creationReceipt(id);
    if (preparation !== undefined) {
      if (!receipt || (receipt.status === 'pending' && receipt.expiresAt <= Date.now()))
        throw new QueueError(409, 'This group preparation expired or was deleted. Start again.');
      if (receipt.adminHash !== adminHash || receipt.memberHash !== memberHash)
        throw new QueueError(403, 'Group preparation credentials do not match.');
      if (receipt.status === 'created') {
        let state: InternalState;
        try {
          state = await this.load(id);
        } catch (error) {
          if (error instanceof QueueError && error.status === 404)
            throw new QueueError(409, 'This group was deleted. Start again.');
          throw error;
        }
        const member = requireMember(state, memberHash);
        return {
          ...credentials,
          memberId: member.id,
          adminMemberId: state.metadata.adminMemberId,
          snapshot: await this.snapshot(state, memberHash),
        };
      }
    }
    const memberId = crypto.randomUUID(),
      now = new Date().toISOString(),
      metadata: Metadata = {
        members: [{ id: memberId, name: creatorName, tokenHash: memberHash }],
        adminMemberId: memberId,
        rounds: [],
        routes: [],
      };
    const groupId = await this.writer.db.insert('groups', {
      key: id,
      revision: 0,
      adminHash,
      metadata: clean({ adminMemberId: memberId }),
      createdAt: now,
      updatedAt: now,
    });
    await this.writer.db.insert('members', {
      groupId,
      key: memberId,
      value: clean(metadata.members[0]),
    });
    if (receipt) await this.writer.db.patch(receipt._id, { status: 'created' });
    const state = await this.load(id);
    return {
      token,
      adminToken,
      memberToken,
      memberId,
      adminMemberId: memberId,
      snapshot: await this.snapshot(state, memberHash),
    };
  }
  private async load(
    id: string,
    tables: readonly RecordTable[] = RECORD_TABLES,
    allowDeletion = false,
  ): Promise<InternalState> {
    const group = await this.ctx.db
      .query('groups')
      .withIndex('key', (q) => q.eq('key', id))
      .unique();
    if (!group) throw new QueueError(404, 'Queue not found');
    if (group.metadata.deletion && !allowDeletion)
      throw new QueueError(503, 'Group data deletion is in progress. Please retry shortly.');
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
  async proveMembership(token: string, memberToken: string) {
    assertEditable(token);
    const state = await this.load(await this.resolveId(token), ['members']);
    const member = requireMember(state, await digest(memberToken));
    return { groupId: state.group._id, memberId: member.id };
  }
  async rotatePersonMembership(linkId: Id<'personGroupLinks'>, personId: Id<'people'>) {
    const link = await this.ctx.db.get(linkId);
    if (!link || link.personId !== personId)
      throw new QueueError(403, 'Membership ownership required.');
    const group = await this.ctx.db.get(link.groupId);
    if (!group) throw new QueueError(404, 'Group unavailable.');
    const state = await this.load(group.key, ['members']);
    const member = state.metadata.members.find((row) => row.id === link.memberId);
    if (!member) throw new QueueError(403, 'Membership unavailable.');
    const memberToken = randomToken();
    member.tokenHash = await digest(memberToken);
    const adminToken = state.metadata.adminMemberId === member.id ? randomToken() : undefined;
    if (adminToken) await this.writer.db.patch(group._id, { adminHash: await digest(adminToken) });
    await this.removeMemberPush(state, member.id);
    await this.commit(state, ['members'], {});
    return { memberToken, adminToken };
  }
  async linkPerson(token: string, memberToken: string, person: Doc<'people'>) {
    const proof = await this.proveMembership(token, memberToken);
    const existing = await this.ctx.db
      .query('personGroupLinks')
      .withIndex('groupMember', (q) =>
        q.eq('groupId', proof.groupId).eq('memberId', proof.memberId),
      )
      .unique();
    if (existing) {
      if (existing.personId !== person._id)
        throw new QueueError(
          409,
          'This membership belongs to another Gaute identity. Use an explicit switch or merge.',
        );
      return { linked: true };
    }
    const owned = await this.ctx.db
      .query('personGroupLinks')
      .withIndex('person', (q) => q.eq('personId', person._id))
      .take(101);
    if (owned.length >= 100)
      throw new QueueError(409, 'Group identity limit reached. Remove an old membership first.');
    await this.writer.db.insert('personGroupLinks', {
      ...proof,
      personId: person._id,
      createdAt: Date.now(),
      publication: { fields: {}, counts: {} },
    });
    return { linked: true };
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
    viewerPerson?: Id<'people'>,
  ) {
    const me = access === 'edit' ? memberForHash(state, memberHash) : undefined;
    const accepted = me
      ? await this.ctx.db
          .query('operations')
          .withIndex('queueMember', (q) =>
            q.eq('groupId', state.group._id).eq('memberId', me.id).eq('actionDigest', undefined),
          )
          .order('desc')
          .take(100)
      : [];
    return clean({
      ...project(
        state,
        memberHash,
        access,
        await groupPrivacyPolicy(this.ctx, state.group._id, me?.id, viewerPerson),
      ),
      acceptedOperationIds: accepted.filter((op) => !op.actionDigest).map((op) => op.key),
    });
  }
  async get(token: string, auth: QueueHeaders = {}) {
    const state = await this.load(await this.resolveId(token), RECORD_TABLES, true),
      view = VIEW_TOKEN.test(token);
    const memberHash = await this.authorizeRead(state, token, auth);
    return this.snapshot(state, memberHash, view ? 'view' : 'edit', auth.viewerPerson);
  }
  private async authorizeRead(state: InternalState, token: string, auth: QueueHeaders) {
    const view = VIEW_TOKEN.test(token);
    if (
      view &&
      (!state.metadata.viewTokenHash || state.metadata.viewTokenHash !== (await digest(token)))
    )
      throw new QueueError(403, 'This view invite is no longer valid');
    const memberHash = view ? '' : await digest(auth.memberToken);
    if (auth.memberToken && !view) requireMember(state, memberHash);
    if (auth.memberToken) {
      const member = memberForHash(state, memberHash);
      if (member) {
        const link = await this.ctx.db
          .query('personGroupLinks')
          .withIndex('groupMember', (q) =>
            q.eq('groupId', state.group._id).eq('memberId', member.id),
          )
          .unique();
        const owner = link ? await this.ctx.db.get(link.personId) : null;
        if (link && (!owner || owner.deletedAt !== undefined || owner.mergingAt !== undefined))
          throw new QueueError(403, 'This group identity is unavailable.');
      }
    }
    return memberHash;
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
      refreshFields?: string[];
    } | void>,
  ) {
    assertEditable(token);
    const memberHash = await digest(auth.memberToken),
      adminHash = await digest(auth.adminToken);
    const state = await this.load(await this.resolveId(token), tables);
    const member = auth.memberToken ? requireMember(state, memberHash) : undefined;
    const link = member
      ? await this.ctx.db
          .query('personGroupLinks')
          .withIndex('groupMember', (q) =>
            q.eq('groupId', state.group._id).eq('memberId', member.id),
          )
          .unique()
      : null;
    const owner = link ? await this.ctx.db.get(link.personId) : null;
    if (link && (!owner || owner.deletedAt !== undefined || owner.mergingAt !== undefined))
      throw new QueueError(403, 'This group identity is unavailable.');
    const before = owner
      ? (JSON.parse(JSON.stringify({ items: state.items, metadata: state.metadata })) as Pick<
          InternalState,
          'items' | 'metadata'
        >)
      : undefined;
    const policy = owner
      ? await this.ctx.db
          .query('socialPolicies')
          .withIndex('owner', (q) => q.eq('ownerId', owner._id))
          .unique()
      : null;
    const ghost = Boolean(
      policy &&
      policy.ghost !== 'off' &&
      (policy.ghostUntil === undefined || policy.ghostUntil > Date.now()),
    );
    const approval = auth.socialActor;
    if (
      approval &&
      (!owner ||
        approval.personId !== owner._id ||
        approval.privacyRevision !== owner.privacyRevision)
    )
      throw new QueueError(409, 'Privacy changed. Review this group action.');
    if (!auth.manageEvening) this.assertEvening(state, auth, member);
    const result = (await change(state, memberHash, adminHash)) || {};
    if (owner && link && before && result.count !== 0) {
      const changedFields: string[] = [...(result.refreshFields ?? [])];
      if (state.metadata.name !== before.metadata.name) changedFields.push('group:name');
      const counts: { itemId: string; previous: number; next: number }[] = [];
      let personalOnly = !changedFields.length;
      for (const item of state.items) {
        const old = before.items.find((x) => x.id === item.id);
        if (!old) {
          changedFields.push('item:' + item.id + ':create');
          personalOnly = false;
        }
        if (old?.note !== item.note) changedFields.push('item:' + item.id + ':note');
        if (
          old &&
          (old.done !== item.done || old.rank !== item.rank || old.deleted !== item.deleted)
        )
          personalOnly = false;
        const previous = old?.beerCounts?.[member!.id] ?? 0,
          next = item.beerCounts?.[member!.id] ?? 0;
        if (previous !== next) counts.push({ itemId: item.id, previous, next });
      }
      for (const route of state.metadata.routes ?? [])
        if (
          JSON.stringify(route) !==
          JSON.stringify(before.metadata.routes?.find((x) => x.id === route.id))
        ) {
          changedFields.push('route:' + route.id);
          personalOnly = false;
        }
      for (const round of state.metadata.rounds ?? []) {
        const old = before.metadata.rounds?.find((x) => x.id === round.id);
        if (!old || old.status !== round.status) personalOnly = false;
        if (old?.scores[member!.id] !== round.scores[member!.id])
          changedFields.push('score:' + round.id);
      }
      const afterMember = state.metadata.members.find((x) => x.id === member!.id);
      const previousMember = before.metadata.members.find((x) => x.id === member!.id);
      for (const [key, cell] of [
        ['checkedInAt', 'member:presence'],
        ['travel', 'member:travel'],
      ] as const)
        if (JSON.stringify(afterMember?.[key]) !== JSON.stringify(previousMember?.[key])) {
          changedFields.push(cell);
          if (afterMember?.[key]) personalOnly = false;
        }
      if (JSON.stringify(state.metadata.travel) !== JSON.stringify(before.metadata.travel)) {
        changedFields.push('group:travel');
        if (state.metadata.travel) personalOnly = false;
      }
      if (state.metadata.currentVenueId !== before.metadata.currentVenueId) {
        changedFields.push('group:venue');
        personalOnly = false;
      }
      for (const event of state.metadata.notifications ?? [])
        if (!before.metadata.notifications?.some((x) => x.id === event.id)) {
          changedFields.push('notification:' + event.id);
          personalOnly = false;
        }
      const paymentChanged =
        JSON.stringify(state.metadata.paymentRounds) !==
        JSON.stringify(before.metadata.paymentRounds);
      if (paymentChanged) {
        personalOnly = false;
        const privacy = await groupPrivacyPolicy(
          this.ctx,
          state.group._id,
          member!.id,
          auth.viewerPerson,
        );
        if (before.metadata.paymentRounds?.order.some((id) => !privacy.field(id, 'payment')))
          throw new QueueError(
            409,
            'Round bookkeeping is hidden by participant privacy. Each participant must choose to share their own details.',
          );
      }
      const stale =
        result.operations?.some(
          (op) =>
            op.occurredAt !== undefined &&
            (op.privacyRevision !== owner.privacyRevision || op.occurredAt < Date.now() - 300000),
        ) ||
        Boolean(
          policy?.groupHiddenPeriods?.length &&
          result.operations?.some((op) => op.privacyRevision === undefined),
        );
      const privateOnly = Boolean(
        !sharingEnabled() ||
        owner.suspendedAt !== undefined ||
        ((ghost || stale) &&
          !(approval?.exceptionConfirmed || (!ghost && approval?.reviewChanges))),
      );
      if (
        privateOnly &&
        !personalOnly &&
        (changedFields.length || paymentChanged || result.operations?.length)
      )
        throw new QueueError(
          409,
          'Ghost mode or privacy changed. Review this group action before sharing.',
        );
      if (ghost && approval?.exceptionConfirmed && !sharingEnabled())
        throw new QueueError(403, 'Sharing is paused.');
      const night = resolveSocialNight(
        Date.now(),
        approval?.timeZone ?? policy?.night?.timeZone ?? 'UTC',
        policy?.night,
      );
      if (
        !ghost &&
        !privateOnly &&
        changedFields.some((field) => field === 'member:presence' || field === 'member:travel')
      ) {
        if (!approval?.timeZone && !policy?.night)
          throw new QueueError(409, 'Update Gaute to confirm the sharing timezone.');
        if (policy) await this.writer.db.patch(policy._id, { night });
        else
          await this.writer.db.insert('socialPolicies', {
            ownerId: owner._id,
            ghost: 'off',
            night,
          });
      }
      const liveChanged = changedFields.some(
        (field) => field === 'member:presence' || field === 'member:travel',
      );
      const previousLiveMark = Math.max(
        link.publication.fields?.['member:presence']?.liveStatusRevision ?? 0,
        link.publication.fields?.['member:travel']?.liveStatusRevision ?? 0,
      );
      const replacesLive =
        liveChanged &&
        (Boolean(afterMember?.checkedInAt || afterMember?.travel) ||
          previousLiveMark === (owner.liveStatusRevision ?? 0));
      const currentOwner = replacesLive
        ? await advanceLiveStatus(this.writer, owner, Date.now())
        : owner;
      if (!currentOwner)
        throw new QueueError(409, 'A newer status already exists. Refresh before sharing.');
      if (replacesLive) {
        const intent = await this.ctx.db
          .query('socialIntents')
          .withIndex('owner', (q) => q.eq('ownerId', owner._id))
          .unique();
        if (intent) await this.writer.db.delete(intent._id);
      }
      await stampGroupPublication(
        this.writer,
        link,
        currentOwner,
        changedFields,
        counts,
        Boolean(ghost && approval?.exceptionConfirmed),
        privateOnly,
        state.metadata.members.filter((m) => m.id !== member!.id).map((m) => m.id),
        night.timeZone,
      );
    }
    return this.commit(state, tables, result, memberHash);
  }
  async personGroupChoice(groupKey: string, person: Doc<'people'>, memberId?: string) {
    const group = await this.ctx.db
      .query('groups')
      .withIndex('key', (q) => q.eq('key', groupKey))
      .unique();
    if (!group) return null;
    const links = await this.ctx.db
      .query('personGroupLinks')
      .withIndex('person', (q) => q.eq('personId', person._id))
      .take(101);
    const link = links.find(
      (row) => row.groupId === group._id && (!memberId || row.memberId === memberId),
    );
    if (!link) return null;
    const state = await this.load(group.key, ['members']);
    const member = state.metadata.members.find((row) => row.id === link.memberId);
    if (!member || member.leftTonight || state.metadata.eveningClosedAt) return null;
    const snapshot = await this.snapshot(state, member.tokenHash, 'edit', person._id);
    return {
      linkId: link._id,
      eveningRevision: state.metadata.eveningRevision ?? 1,
      participationRevision: member.participationRevision ?? 1,
      members: snapshot.metadata.members.map((row) => ({ id: row.id, name: row.name })),
    };
  }
  async assertPersonEvening(
    linkId: Id<'personGroupLinks'>,
    person: Doc<'people'>,
    audience: string[],
    eveningRevision = 1,
    participationRevision = 1,
  ) {
    const link = await this.ctx.db.get(linkId);
    if (!link || link.personId !== person._id)
      throw new QueueError(403, 'Prove your own evening membership.');
    const group = await this.ctx.db.get(link.groupId);
    if (!group) throw new QueueError(404, 'Evening unavailable.');
    const choice = await this.personGroupChoice(group.key, person);
    if (
      !choice ||
      choice.eveningRevision !== eveningRevision ||
      choice.participationRevision !== participationRevision ||
      JSON.stringify(choice.members.map((row) => row.id).sort()) !==
        JSON.stringify([...audience].sort())
    )
      throw new QueueError(409, 'The evening audience changed. Review this check-in.');
    return { link, group, choice };
  }
  async publishPersonVisit(
    linkId: Id<'personGroupLinks'>,
    person: Doc<'people'>,
    venue: { key: string; name: string },
    occurredAt: number,
    timeZone: string,
    audience: string[],
    eveningRevision = 1,
    participationRevision = 1,
  ) {
    const { link, group, choice } = await this.assertPersonEvening(
      linkId,
      person,
      audience,
      eveningRevision,
      participationRevision,
    );
    const state = await this.load(group.key, ['members', 'notifications']);
    const member = state.metadata.members.find((row) => row.id === link.memberId)!;
    delete member.travel;
    member.checkedInVenueId = venue.key;
    member.checkedInVenueName = venue.name;
    member.checkedInAt = new Date(occurredAt).toISOString();
    // Group-only attendance never creates a friends feed entry. Delivery still
    // rechecks the linked person's current policy and frozen expiry.
    const notification = this.addNotification(state, member, 'check-in', venue.key, venue.name);
    await stampGroupPublication(
      this.writer,
      link,
      person,
      ['member:presence', 'member:travel', 'notification:' + notification.id],
      [],
      false,
      false,
      choice.members.filter((row) => row.id !== member.id).map((row) => row.id),
      timeZone,
    );
    await this.commit(state, ['members', 'notifications'], { notification });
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
    // Check-ins can arrive faster than the push provider acknowledges them.
    // In-app notifications remain available when the bounded delivery queue is full.
    const queued = await this.writer.db
      .query('pushDeliveries')
      .withIndex('group', (q) => q.eq('groupId', state.group._id))
      .paginate({
        cursor: null,
        numItems: 1000,
        maximumRowsRead: 1000,
        maximumBytesRead: 1024 * 1024,
      });
    if (!queued.isDone || queued.page.length >= 1000) return;
    let capacity = 1000 - queued.page.length;
    const subscriptions = await this.writer.db
      .query('pushSubscriptions')
      .withIndex('member', (q) => q.eq('groupId', state.group._id))
      .collect();
    for (const subscription of subscriptions) {
      if (
        !event.recipientIds.includes(subscription.memberId) ||
        state.metadata.members.find((member) => member.id === subscription.memberId)?.pushConsent
          ?.enabled === false
      )
        continue;
      if (capacity-- <= 0) break;
      const id = await this.writer.db.insert('pushDeliveries', {
        groupId: state.group._id,
        eveningRevision: state.metadata.eveningRevision ?? 1,
        participationRevision:
          state.metadata.members.find((m) => m.id === subscription.memberId)
            ?.participationRevision ?? 1,
        actorParticipationRevision:
          state.metadata.members.find((m) => m.id === event.memberId)?.participationRevision ?? 1,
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
    let changes: QueueOperation[];
    try {
      changes = parseInput(operationsSchema, operations);
    } catch (error) {
      if (error instanceof QueueError && Array.isArray(operations) && operations.length <= 100)
        throw new QueueError(
          error.status,
          error.message,
          operations
            .filter(
              (op) => !validOperation(op) && typeof op?.id === 'string' && op.id.length <= 160,
            )
            .map((op) => op.id),
        );
      throw error;
    }
    return this.mutate(token, auth, ['members', 'items'], async (state, memberHash) => {
      const member = requireMember(state, memberHash);
      for (const op of changes)
        this.assertEvening(
          state,
          {
            eveningRevision: op.eveningRevision ?? 1,
            participationRevision: op.participationRevision ?? 1,
          },
          member,
        );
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
          throw new QueueError(403, 'You can only change your own beer count.', [op.id]);
        if (
          op.type === 'add' &&
          op.item?.beerCounts &&
          Object.keys(op.item.beerCounts).some((id) => id !== member?.id)
        )
          throw new QueueError(403, 'You can only add your own beer counts.', [op.id]);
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
      const changed = new Set(fresh.map((op) => op.itemId)),
        invalid = new Set<string>();
      merged.items = merged.items.map((item) => {
        if (!changed.has(item.id)) return item;
        const normalized = normalizeStoredItem(item);
        if (!normalized) invalid.add(item.id);
        return normalized ?? item;
      });
      if (invalid.size)
        throw new QueueError(
          400,
          'This bar exceeds the shared queue metadata limits.',
          fresh.filter((op) => invalid.has(op.itemId)).map((op) => op.id),
        );
      if (merged.items.length > 300) {
        const ids = new Set(state.items.map((item) => item.id));
        const rejected: string[] = [];
        for (const op of fresh) {
          if (op.type !== 'add' || ids.has(op.itemId)) continue;
          if (ids.size >= 300) rejected.push(op.id);
          ids.add(op.itemId);
        }
        throw new QueueError(
          400,
          'This queue has reached its 300-item limit. Start a new evening.',
          rejected,
        );
      }
      if (
        fresh.some(
          (op) =>
            op.type === 'add' ||
            op.type === 'remove' ||
            (op.type === 'patch' && op.patch?.done !== undefined),
        )
      )
        state.metadata.planProgressVersion = (state.metadata.planProgressVersion ?? 0) + 1;
      state.items = merged.items;
      return { operations: fresh, count: fresh.length };
    });
  }
  async prepareJoin(token: string) {
    assertEditable(token);
    const state = await this.load(await this.resolveId(token), []);
    let secret = state.metadata.joinSecret;
    if (!secret) {
      secret = randomToken();
      await this.writer.db.patch(state.group._id, {
        metadata: { ...state.group.metadata, joinSecret: secret },
      });
    }
    const nonce = randomToken();
    const signature = await crypto.subtle.sign(
      'HMAC',
      await joinSigningKey(secret),
      new TextEncoder().encode(state.group.key + '.' + nonce),
    );
    return { joinToken: 'join.' + nonce + '.' + encodeToken(new Uint8Array(signature)) };
  }
  async member(token: string, data: unknown, auth: QueueHeaders = {}) {
    assertEditable(token);
    const input = parseInput(memberSchema, data);
    const name = input.name ?? 'Friend',
      newToken = auth.memberToken || input.joinToken || randomToken(),
      memberHash = await digest(newToken),
      newId = crypto.randomUUID();
    let memberId = '';
    await this.mutate(token, { ...auth, manageEvening: true }, ['members'], async (state) => {
      const existing = memberForHash(state, memberHash);
      if (existing) {
        requireMember(state, memberHash);
        existing.name = name;
        memberId = existing.id;
      } else {
        if (auth.memberToken) throw new QueueError(403, 'Member identity not recognized');
        if (state.metadata.eveningClosedAt)
          throw new QueueError(409, 'Tonight has ended. Ask the admin to start another evening.');
        if (
          input.joinToken &&
          !(await validJoinToken(input.joinToken, state.group.key, state.metadata.joinSecret))
        )
          throw new QueueError(409, 'This join request expired. Open the invite again.');
        if (state.metadata.members.length >= 50)
          throw new QueueError(400, 'This queue already has50 members');
        state.metadata.members.push({ id: newId, name, tokenHash: memberHash });
        if (state.metadata.paymentRounds)
          state.metadata.paymentRounds = includeRoundMembers(
            state.metadata.paymentRounds,
            state.metadata.members.filter((x) => !x.suspended).map((x) => x.id),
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
  /** A retry receipt contains no input, credentials, report text, or route path. */
  async withActionReceipt<T>(
    token: string,
    data: unknown,
    auth: QueueHeaders,
    method: string,
    work: () => Promise<T>,
  ): Promise<T> {
    if (!data || typeof data !== 'object' || !('requestId' in data)) return work();
    const { requestId, ...input } = data as Record<string, unknown>;
    if (typeof requestId !== 'string' || !/^action-[a-zA-Z0-9-]{1,150}$/.test(requestId))
      throw new QueueError(400, 'Invalid online action identity.');
    const state = await this.load(
      await this.resolveId(token),
      method === 'presence'
        ? ['members', 'items']
        : method === 'ratings'
          ? ['members', 'rounds']
          : ['members'],
    );
    const memberHash = await this.authorizeRead(state, token, auth);
    const member =
      (VIEW_TOKEN.test(token) || !auth.memberToken) &&
      method === 'safety' &&
      input.action === 'report'
        ? undefined
        : requireMember(state, memberHash);
    const actor = member?.id ?? 'viewer-' + (await digest(token));
    const actionDigest = await digest(canonicalActionInput([method, input]));
    const previous = await this.ctx.db
      .query('operations')
      .withIndex('groupKey', (q) => q.eq('groupId', state.group._id).eq('key', requestId))
      .unique();
    if (previous) {
      if (previous.memberId !== actor || previous.actionDigest !== actionDigest)
        throw new QueueError(409, 'This online action identity was already used.');
      return previous.actionResult as T;
    }
    if (
      (method === 'presence' &&
        (input.scope === 'journey' || input.scope === 'group' || input.scope === undefined)) ||
      (method === 'ratings' && (input.action === 'vote' || input.action === 'start')) ||
      method === 'comeHere'
    ) {
      const snapshot = project(state, memberHash);
      const expected =
        method === 'presence'
          ? presenceActionState(snapshot, member?.id, input)
          : method === 'ratings'
            ? input.action === 'start'
              ? ratingStartActionState(snapshot, input.venueId)
              : ratingActionState(snapshot, input.roundId)
            : invitationActionState(snapshot, member?.id);
      if (typeof input.expectedState !== 'string' || input.expectedState !== expected)
        throw new QueueError(
          409,
          'The relevant group state changed. Check it before trying this action again.',
        );
    }
    // Like queue operation IDs, tiny receipts survive until membership erasure.
    // Point lookups and existing bounded erasure do not grow with history reads.
    const result = await work();
    if (new TextEncoder().encode(JSON.stringify(result ?? null)).byteLength > 2048)
      throw new QueueError(500, 'Online action receipt exceeds its storage limit.');
    await this.writer.db.insert('operations', {
      groupId: state.group._id,
      key: requestId,
      memberId: actor,
      actionDigest,
      actionResult: result ?? null,
    });
    return result;
  }
  async paymentRounds(token: string, data: unknown, auth: QueueHeaders = {}) {
    return this.mutate(token, auth, ['members'], async (state, memberHash) => {
      const member = requireMember(state, memberHash);
      const input = parseInput(paymentSchema, data);
      try {
        if (input.action === 'start') {
          if (state.metadata.paymentRounds) return { count: 0 };
          state.metadata.paymentRounds = {
            ...startRoundPayments(
              state.metadata.members.filter((x) => !x.suspended && !x.leftTonight).map((x) => x.id),
              () => crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296,
            ),
            generation: crypto.randomUUID(),
          };
        } else {
          const current = state.metadata.paymentRounds;
          if (!current) throw new RoundPaymentError(400, 'Start the round order first.');
          if (
            data &&
            typeof data === 'object' &&
            'requestId' in data &&
            (input.expectedRoundId === undefined ||
              input.expectedRoundId !== (current.generation ?? null))
          )
            throw new RoundPaymentError(
              409,
              'The round order changed. Check who pays next and try again.',
            );
          const payer =
            input.action === 'paid'
              ? current.order[current.nextIndex]
              : current.lastPayment?.memberId;
          if (payer && member.blockedMemberIds?.includes(payer))
            throw new QueueError(403, 'Another group member must record this round.');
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
        const existing = state.metadata.rounds.find(
          (round) => round.venueId === input.venueId && round.status === 'voting',
        );
        if (existing) {
          if (state.metadata.currentRoundId === existing.id) return { count: 0 };
          state.metadata.currentRoundId = existing.id;
          return;
        }
        if (state.metadata.rounds.length >= 30)
          throw new QueueError(400, 'Rating-round limit reached');
        const round: RatingRound = {
          id: crypto.randomUUID(),
          venueId: input.venueId,
          venueName: input.venueName,
          status: 'voting',
          eligibleMemberIds: state.metadata.members
            .filter((x) => !x.suspended && !x.leftTonight)
            .map((x) => x.id),
          scores: {},
          scoreVersions: {},
        };
        state.metadata.rounds.push(round);
        state.metadata.currentRoundId = round.id;
        return;
      }
      const round = state.metadata.rounds.find((x) => x.id === input.roundId);
      if (!round) throw new QueueError(404, 'Rating round not found');
      if (round.status === 'closed')
        throw new QueueError(409, 'This rating belongs to an ended evening.');
      if (input.action === 'reveal') {
        requireAdmin(state, adminHash, memberHash);
        round.status = 'revealed';
        return;
      }
      const me = requireMember(state, memberHash);
      if (round.status === 'revealed') {
        if (round.scores[me.id] === input.score) return { count: 0 };
        throw new QueueError(409, 'This round is already revealed');
      }
      if (!round.eligibleMemberIds.includes(me.id))
        throw new QueueError(403, 'You joined after this round started. Vote in the next round.');
      round.scores[me.id] = input.score;
      round.scoreVersions = {
        ...round.scoreVersions,
        [me.id]: (round.scoreVersions?.[me.id] ?? 0) + 1,
      };
      const link = await this.ctx.db
        .query('personGroupLinks')
        .withIndex('groupMember', (q) => q.eq('groupId', state.group._id).eq('memberId', me.id))
        .unique();
      const privacy = link
        ? await this.ctx.db
            .query('socialPolicies')
            .withIndex('owner', (q) => q.eq('ownerId', link.personId))
            .unique()
        : null;
      const voteOwner = link ? await this.ctx.db.get(link.personId) : null;
      const privateVote =
        (Boolean(link) && (!sharingEnabled() || voteOwner?.suspendedAt !== undefined)) ||
        Boolean(
          privacy &&
          privacy.ghost !== 'off' &&
          (privacy.ghostUntil === undefined || privacy.ghostUntil > Date.now()) &&
          !auth.socialActor?.exceptionConfirmed,
        );
      if (!privateVote && round.eligibleMemberIds.every((id) => round.scores[id] !== undefined))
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
    return this.mutate(
      token,
      { ...auth, manageEvening: true },
      RECORD_TABLES,
      async (state, memberHash, adminHash) => {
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
      },
    );
  }
  private async report(token: string, input: ContentReport, auth: QueueHeaders) {
    // Authenticate and load the group once, including for view-only reporters.
    const state = await this.load(await this.resolveId(token));
    await this.authorizeRead(state, token, auth);
    const member =
      auth.memberToken && !VIEW_TOKEN.test(token)
        ? requireMember(state, await digest(auth.memberToken))
        : undefined;
    const reporterHash = await digest(member ? auth.memberToken : token);
    const recent = await this.writer.db
      .query('contentReports')
      .withIndex('reporter', (q) =>
        q
          .eq('groupId', state.group._id)
          .eq('reporterHash', reporterHash)
          .gt('createdAt', Date.now() - 86400000),
      )
      .take(10);
    const retained = await this.writer.db
      .query('contentReports')
      .withIndex('group', (q) => q.eq('groupId', state.group._id))
      .take(100);
    if (recent.length >= 10 || retained.length >= 100)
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
      // One mutation can rotate several groups, and paginate() is single-use.
      .take(1000);
    // Legacy queues may exceed the admission limit. Delivery rechecks membership
    // and blocking, so any remaining obsolete jobs are inert until reclaimed.
    for (const delivery of deliveries)
      if (match(delivery)) await this.writer.db.delete(delivery._id);
  }
  private async suspendMember(state: InternalState, memberId: string) {
    const member = state.metadata.members.find((m) => m.id === memberId);
    if (!member) throw new QueueError(404, 'Member not found');
    member.suspended = true;
    for (const round of state.metadata.rounds) {
      delete round.scores[memberId];
      if (round.scoreVersions) delete round.scoreVersions[memberId];
      round.eligibleMemberIds = round.eligibleMemberIds.filter((id) => id !== memberId);
      if (round.eligibleMemberIds.every((id) => round.scores[id] !== undefined))
        round.status = 'revealed';
    }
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
  private async removeMemberPush(state: InternalState, memberId: string, removeDeliveries = true) {
    const subscriptions = await this.writer.db
      .query('pushSubscriptions')
      .withIndex('member', (q) => q.eq('groupId', state.group._id).eq('memberId', memberId))
      .collect();
    for (const subscription of subscriptions) await this.writer.db.delete(subscription._id);
    if (removeDeliveries)
      await this.removePushDeliveries(
        state,
        (job) => job.memberId === memberId || job.event.memberId === memberId,
      );
  }
  async deleteMembership(token: string, auth: QueueHeaders = {}) {
    assertEditable(token);
    if (!auth.memberToken) throw new QueueError(403, 'Member identity required');
    const groupKey = await this.resolveId(token),
      hash = await digest(auth.memberToken);
    let state: InternalState;
    try {
      state = await this.load(groupKey, RECORD_TABLES, true);
    } catch (error) {
      if (error instanceof QueueError && error.status === 404) {
        await this.revokeCreation(groupKey, hash);
        return { deleted: true };
      }
      throw error;
    }
    const member = memberForHash(state, hash);
    // Also revoke an abandoned preparation before it creates a membership.
    // A retry after a lost successful response remains safe and idempotent.
    if (!member) {
      if (await validJoinToken(auth.memberToken, state.group.key, state.metadata.joinSecret))
        await this.writer.db.patch(state.group._id, {
          metadata: { ...state.group.metadata, joinSecret: randomToken() },
        });
      await this.revokeCreation(groupKey, hash);
      return { deleted: true };
    }
    return this.deleteMembershipState(state, member);
  }
  // Internal deletion worker: the person/group link is the ownership proof,
  // never a display name or a caller-provided member ID.
  async erasePersonGroup(linkId: Id<'personGroupLinks'>, personId: Id<'people'>) {
    const link = await this.ctx.db.get(linkId);
    if (!link || link.personId !== personId)
      throw new QueueError(403, 'Membership ownership required.');
    const group = await this.ctx.db.get(link.groupId);
    if (!group) {
      await this.writer.db.delete(link._id);
      return { deleted: true };
    }
    const state = await this.load(group.key, RECORD_TABLES, true);
    const member = state.metadata.members.find((row) => row.id === link.memberId);
    if (!member) {
      await this.writer.db.delete(link._id);
      return { deleted: true };
    }
    return this.deleteMembershipState(state, member);
  }
  // Internal continuation authority comes exclusively from the persisted marker.
  async continueDeletion(groupId: Doc<'groups'>['_id'], continuation: string) {
    const group = await this.writer.db.get(groupId);
    if (!group || group.metadata.deletion?.continuation !== continuation) return null;
    const state = await this.load(group.key, RECORD_TABLES, true);
    const member = state.metadata.members.find((m) => m.id === state.metadata.deletion?.memberId);
    if (!member) return null;
    return this.deleteMembershipState(state, member);
  }
  private async deleteMembershipState(state: InternalState, member: Member) {
    if (state.metadata.deletion && state.metadata.deletion.memberId !== member.id)
      throw new QueueError(
        503,
        'Another member data deletion is in progress. Please retry shortly.',
      );
    await this.revokeCreation(state.group.key, member.tokenHash);
    // Existing members still recover by their token hash. A deleted credential
    // cannot recreate its former identity through the unauthenticated join path.
    state.metadata.joinSecret = randomToken();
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
    const lastMember = state.metadata.members.length === 1;
    const progress: NonNullable<Metadata['deletion']> = state.metadata.deletion ?? {
      memberId: id,
      reportCursor: null,
      reportsDone: false,
      pushDone: false,
    };
    const pending = async () => {
      progress.continuation = crypto.randomUUID();
      state.metadata.deletion = progress;
      await this.writer.db.patch(state.group._id, {
        metadata: clean({ ...state.group.metadata, deletion: progress }),
      });
      await this.writer.scheduler.runAfter(0, internal.groups.continueDeletion, {
        groupId: state.group._id,
        continuation: progress.continuation,
      });
      return { deleted: false, pending: true } as const;
    };
    const relatedReport = (report: Doc<'contentReports'>) =>
      lastMember ||
      report.reporterId === id ||
      (report.target === 'member' && report.targetId === id) ||
      (report.target === 'route' && authoredRouteIds.has(report.targetId)) ||
      (report.target === 'item' && authoredItemIds.has(report.targetId));
    if (!progress.reportsDone) {
      const reports = await this.writer.db
        .query('contentReports')
        .withIndex('group', (q) => q.eq('groupId', state.group._id))
        .paginate({
          cursor: progress.reportCursor,
          numItems: 50,
          maximumRowsRead: 50,
          maximumBytesRead: 1024 * 1024,
        });
      for (const report of reports.page)
        if (relatedReport(report)) await this.writer.db.delete(report._id);
      progress.reportCursor = reports.continueCursor;
      progress.reportsDone = reports.isDone;
      return pending();
    }
    // Clear the durable queue in bounded batches, including legacy jobs whose
    // oversized tokens predate validation. Peers retain their in-app events.
    if (!progress.pushDone) {
      const deliveries = await this.writer.db
        .query('pushDeliveries')
        .withIndex('group', (q) => q.eq('groupId', state.group._id))
        .paginate({
          cursor: null,
          numItems: 100,
          maximumRowsRead: 100,
          maximumBytesRead: 1024 * 1024,
        });
      for (const delivery of deliveries.page) await this.writer.db.delete(delivery._id);
      progress.pushDone = deliveries.isDone;
      return pending();
    }
    const operations = await this.writer.db
      .query('operations')
      .withIndex(lastMember ? 'groupKey' : 'member', (q) =>
        lastMember
          ? q.eq('groupId', state.group._id)
          : q.eq('groupId', state.group._id).eq('memberId', id),
      )
      .paginate({
        cursor: null,
        numItems: 1000,
        maximumRowsRead: 1000,
        maximumBytesRead: 1024 * 1024,
      });
    for (const operation of operations.page) await this.writer.db.delete(operation._id);
    if (!operations.isDone) return pending();
    const personLink = await this.ctx.db
      .query('personGroupLinks')
      .withIndex('groupMember', (q) => q.eq('groupId', state.group._id).eq('memberId', id))
      .unique();
    if (personLink) await this.writer.db.delete(personLink._id);
    await this.removeMemberPush(state, id, false);
    delete state.metadata.deletion;
    if (state.metadata.nameMemberId === id) {
      delete state.metadata.name;
      delete state.metadata.nameMemberId;
      state.metadata.saved = false;
    }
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
      if (round.scoreVersions) delete round.scoreVersions[id];
      round.eligibleMemberIds = round.eligibleMemberIds.filter((memberId) => memberId !== id);
      if (
        round.status === 'voting' &&
        round.eligibleMemberIds.every((memberId) => round.scores[memberId] !== undefined)
      )
        round.status = 'revealed';
    }
    // Reset the rotation rather than retaining a deleted identity in its history.
    delete state.metadata.paymentRounds;
    if (state.metadata.adminMemberId === id) {
      state.metadata.adminMemberId = state.metadata.members.find((m) => !m.suspended)?.id || '';
      await this.writer.db.patch(state.group._id, { adminHash: '' });
    }
    if (!state.metadata.members.length) {
      await this.revokeCreation(state.group.key);
      for (const table of RECORD_TABLES)
        for (const row of state.records[table] || []) await this.writer.db.delete(row._id);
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
            !m.leftTonight &&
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
    return this.mutate(
      token,
      { ...auth, manageEvening: true },
      ['members'],
      async (state, hash) => {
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
        if (
          input.consentId !== undefined ||
          input.consentRevision !== undefined ||
          input.consentEnabled !== undefined
        ) {
          if (
            !input.consentId ||
            input.consentRevision === undefined ||
            input.consentEnabled === undefined ||
            (input.action === 'subscribe' && !input.consentEnabled)
          )
            throw new QueueError(400, 'Invalid push consent identity.');
          const previous = member.pushConsent;
          if (
            previous &&
            (input.consentRevision < previous.revision ||
              (input.consentRevision === previous.revision &&
                (input.consentId !== previous.id || input.consentEnabled !== previous.enabled)))
          )
            throw new QueueError(
              409,
              'Push alert consent changed. Check Notifications before trying again.',
            );
          member.pushConsent = {
            id: input.consentId,
            revision: input.consentRevision,
            enabled: input.consentEnabled,
          };
        } else if (input.action === 'subscribe' && member.pushConsent?.enabled === false)
          throw new QueueError(
            409,
            'Push alert consent changed. Check Notifications before trying again.',
          );
        if (input.action === 'consent') return;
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
      },
    );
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
        if (personal || travel || input.scope === 'journey')
          member.presenceVersion = (member.presenceVersion ?? 0) + 1;
        if (!personal && !travel)
          state.metadata.journeyVersion = (state.metadata.journeyVersion ?? 0) + 1;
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
          if (member.checkedInVenueName === item.venue) {
            const link = await this.ctx.db
              .query('personGroupLinks')
              .withIndex('groupMember', (q) =>
                q.eq('groupId', state.group._id).eq('memberId', member.id),
              )
              .unique();
            const mark = link?.publication?.fields?.['member:presence'];
            const person = link ? await this.ctx.db.get(link.personId) : null;
            if (
              !link ||
              (mark &&
                !mark.private &&
                mark.expiresAt > Date.now() &&
                (mark.liveStatusRevision ?? 0) === (person?.liveStatusRevision ?? 0) &&
                mark.privacyRevision === auth.socialActor?.privacyRevision)
            )
              return { count: 0 };
            member.checkedInAt = new Date().toISOString();
            return { refreshFields: ['member:presence'] };
          }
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
