import type { SQLDatabase, SQLPreparedStatement } from './database';
import { pushMessage, validPushToken } from './push';
import {
  type GroupNotification,
  type TravelStatus,
  applyOperations,
  type QueueOperation,
  type QueueSnapshot,
  type SharedItem,
} from '../../src/lib/shared-protocol';
import {
  startRoundPayments,
  includeRoundMembers,
  updateRoundPayments,
  RoundPaymentError,
  type RoundPayments,
  type RoundPaymentAction,
} from '../../src/lib/round-payments';
import { conditionLabel } from '../../src/lib/copy';
import { publicPlannedBeer, publicSavedPlan, publicationDate } from '../../src/lib/public-prices';
import { validBeerCounts } from '../../src/lib/tonight';
import { isCityId, isCurrency } from '../../src/lib/cities';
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
};
type RatingRound = {
  id: string;
  venueId: string;
  venueName: string;
  status: 'voting' | 'revealed';
  eligibleMemberIds: string[];
  scores: Record<string, number>;
};
type SavedRoute = { id: string; name: string; plan: Record<string, unknown>; createdAt: string };
type StoredNotification = GroupNotification & { recipientIds: string[] };
export type Metadata = {
  travel?: TravelStatus;
  notifications?: StoredNotification[];
  inactiveMembers?: Member[];
  memberAliases?: { id: string; tokenHash: string; memberId: string }[];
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
type QueueRow = {
  id: string;
  revision: number;
  mutation_id: string;
  admin_hash: string;
  metadata: string;
};
type InternalState = { row: QueueRow; metadata: Metadata; items: SharedItem[] };
export class QueueError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization,Content-Type,X-Queue-Member,X-Queue-Admin',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};
export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers });
}
export const noContent = () => new Response(null, { status: 204, headers });
export function identities(request: Request): QueueHeaders {
  return {
    memberToken: request.headers.get('X-Queue-Member') || undefined,
    adminToken: request.headers.get('X-Queue-Admin') || undefined,
  };
}
const EDIT_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const VIEW_TOKEN = /^view\.([a-f0-9]{64})\.[A-Za-z0-9_-]{43}$/;
function assertEditable(token: string) {
  if (VIEW_TOKEN.test(token)) throw new QueueError(403, 'This invite is view-only');
}
export function bearer(request: Request) {
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer /, '');
  if (!EDIT_TOKEN.test(token) && !VIEW_TOKEN.test(token))
    throw new QueueError(401, 'Invite required');
  return token;
}
export async function body(request: Request, maxBytes = 65536) {
  if (Number(request.headers.get('Content-Length')) > maxBytes)
    throw new QueueError(413, 'Request too large');
  const reader = request.body?.getReader();
  if (!reader) throw new QueueError(400, 'Request body required');
  let bytes = 0;
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel();
      throw new QueueError(413, 'Request too large');
    }
    chunks.push(value);
  }
  const combined = new Uint8Array(bytes);
  let at = 0;
  for (const chunk of chunks) {
    combined.set(chunk, at);
    at += chunk.length;
  }
  try {
    return JSON.parse(new TextDecoder().decode(combined));
  } catch {
    throw new QueueError(400, 'Invalid JSON');
  }
}
export async function handle(action: () => Promise<Response>) {
  try {
    return await action();
  } catch (e) {
    if (e instanceof QueueError) return json({ error: e.message }, e.status);
    console.error('Queue request failed', e instanceof Error ? e.message : 'Unknown error');
    return json({ error: 'Queue service unavailable. Please retry.' }, 503);
  }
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
const text = (value: unknown, max = 2000): value is string =>
  typeof value === 'string' && value.length <= max;
function cleanName(value: unknown, fallback?: string) {
  if (value === undefined && fallback) return fallback;
  if (!text(value, 40) || !value.trim()) throw new QueueError(400, 'Use a name of1–40 characters');
  return value.trim();
}
export function validOperation(value: unknown): value is QueueOperation {
  if (!value || typeof value !== 'object') return false;
  const op = value as QueueOperation;
  if (!text(op.id, 160) || !text(op.itemId, 120) || !op.id || !op.itemId) return false;
  if (op.type === 'remove') return true;
  if (op.type === 'drink')
    return (
      text(op.memberId, 160) &&
      !!op.memberId &&
      op.memberId !== '__proto__' &&
      op.memberId !== 'constructor' &&
      op.memberId !== 'prototype' &&
      (op.delta === 1 || op.delta === -1)
    );
  if (op.type === 'patch') {
    const p = op.patch;
    return (
      !!p &&
      Object.keys(p).length > 0 &&
      Object.entries(p).every(([k, v]) =>
        k === 'note'
          ? text(v)
          : k === 'done'
            ? typeof v === 'boolean'
            : k === 'rank'
              ? typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e12
              : false,
      )
    );
  }
  if (op.type !== 'add' || !op.item) return false;
  const i = op.item;
  const counts = i.beerCounts;
  if (!validBeerCounts(counts)) return false;
  if (i.kind !== undefined && i.kind !== 'bar') return false;
  return (
    i.id === op.itemId &&
    ['id', 'venueId', 'venue', 'beer', 'addedAt', 'condition', 'note'].every((k) =>
      text(i[k as keyof SharedItem]),
    ) &&
    (i.city === undefined || isCityId(i.city)) &&
    (i.currency === undefined || isCurrency(i.currency)) &&
    (i.source === undefined || text(i.source)) &&
    (i.sourceKind === undefined || ['guide', 'menu', 'imported'].includes(i.sourceKind)) &&
    (i.sourcePublishedAt === undefined || !!publicationDate(i.sourcePublishedAt)) &&
    (i.sourceObservedAt === undefined || !!publicationDate(i.sourceObservedAt)) &&
    typeof i.done === 'boolean' &&
    ((i.price > 0 && i.ml > 0) || (i.kind === 'bar' && i.price === 0 && i.ml === 0)) &&
    i.price < 10000 &&
    Number.isFinite(i.price) &&
    i.ml <= 10000 &&
    Number.isInteger(i.ml) &&
    Number.isFinite(i.rank) &&
    Math.abs(i.rank) < 1e12 &&
    !i.deleted
  );
}
function memberForHash(state: InternalState, hash: string) {
  return (
    [...state.metadata.members, ...(state.metadata.inactiveMembers || [])].find(
      (x) => x.tokenHash === hash,
    ) ||
    state.metadata.members.find(
      (x) =>
        x.id === state.metadata.memberAliases?.find((alias) => alias.tokenHash === hash)?.memberId,
    )
  );
}
function project(state: InternalState, memberHash: string, access: 'view' | 'edit' = 'edit') {
  const me = memberForHash(state, memberHash);
  return {
    access,
    ...(me ? { memberId: me.id } : {}),
    revision: state.row.revision,
    items: state.items.map((x) => ({
      ...publicPlannedBeer(x),
      displayCondition: conditionLabel(x.condition),
    })),
    metadata: {
      travel: state.metadata.travel,
      notificationGroupId: state.row.id,
      notifications:
        access === 'edit' && me
          ? (state.metadata.notifications || [])
              .filter((n) => n.recipientIds.includes(me.id))
              .map(({ recipientIds: _, ...event }) => event)
          : [],
      notificationsReadRevision: me?.notificationsReadRevision || 0,
      paymentRounds: state.metadata.paymentRounds,
      members: state.metadata.members.map(
        ({ id, name, checkedInVenueId, checkedInVenueName, checkedInAt, travel }) => ({
          id,
          name,
          checkedInVenueId,
          checkedInVenueName,
          checkedInAt,
          travel,
        }),
      ),
      adminMemberId: state.metadata.adminMemberId,
      currentVenueId: state.metadata.currentVenueId,
      currentVenueName:
        state.metadata.currentVenueName ||
        state.items.find((x) => !x.deleted && x.venueId === state.metadata.currentVenueId)?.venue,
      currentRoundId: state.metadata.currentRoundId,
      rounds: state.metadata.rounds.map((round) => ({
        id: round.id,
        venueId: round.venueId,
        venueName: round.venueName,
        status: round.status,
        eligibleMemberIds: round.eligibleMemberIds,
        submittedMemberIds: Object.keys(round.scores),
        ...(me && round.scores[me.id] !== undefined ? { myScore: round.scores[me.id] } : {}),
        ...(round.status === 'revealed'
          ? {
              ratings: Object.entries(round.scores).map(([memberId, score]) => ({
                memberId,
                score,
              })),
            }
          : {}),
      })),
      routes: state.metadata.routes.map((route) => ({
        ...route,
        plan: publicSavedPlan(route.plan),
      })),
    },
  };
}
function requireMember(state: InternalState, memberHash: string) {
  const member = memberForHash(state, memberHash);
  if (!member) throw new QueueError(403, 'Join this group before making this change');
  return member;
}
function requireAdmin(state: InternalState, adminHash: string) {
  if (!adminHash || adminHash !== state.row.admin_hash)
    throw new QueueError(403, 'Only the queue creator can do this');
}
function validatePlan(value: unknown) {
  const plan = value as Record<string, unknown> | null;
  if (!plan || typeof plan !== 'object' || Array.isArray(plan))
    throw new QueueError(400, 'Route plan required');
  const finite = (n: unknown, min = 0, max = 1e9) =>
    typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
  const place = (v: unknown) => {
    const p = v as Record<string, unknown> | null;
    return (
      !!p &&
      text(p.id, 200) &&
      text(p.name, 300) &&
      finite(p.latitude, -90, 90) &&
      finite(p.longitude, -180, 180)
    );
  };
  if (!place(plan.start) || !place(plan.end))
    throw new QueueError(400, 'Valid route endpoints required');
  if (!Array.isArray(plan.stops) || plan.stops.length > 5)
    throw new QueueError(400, 'Routes require a stops array with at most5 stops');
  for (const v of plan.stops) {
    const stop = v as { venue?: Record<string, unknown>; offer?: Record<string, unknown> };
    if (
      !stop ||
      !place(stop.venue) ||
      !stop.offer ||
      !text(stop.offer.beer, 300) ||
      !finite(stop.offer.price, 0.01, 10000) ||
      !finite(stop.offer.ml, 1, 10000)
    )
      throw new QueueError(400, 'Valid bar and beer details required for each stop');
  }
  let coordinateCount = 0;
  for (const key of ['walk', 'direct']) {
    const route = plan[key] as Record<string, unknown> | null;
    if (
      !route ||
      !finite(route.distance) ||
      !finite(route.duration) ||
      !Array.isArray(route.coordinates) ||
      route.coordinates.length < 2 ||
      route.coordinates.length > 5000 ||
      !route.coordinates.every(
        (p) =>
          Array.isArray(p) && p.length === 2 && finite(p[0], -180, 180) && finite(p[1], -90, 90),
      )
    )
      throw new QueueError(400, 'Valid walking coordinates, distance and duration required');
    coordinateCount += route.coordinates.length;
  }
  if (coordinateCount > 5000)
    throw new QueueError(400, 'Routes may contain up to5000 total coordinates');
  for (const key of ['considered', 'requestedStops', 'maxExtraSeconds'])
    if (!finite(plan[key])) throw new QueueError(400, 'Route planning details required');
  return plan;
}
export class SharedQueue {
  db: SQLDatabase;
  constructor(
    db: SQLDatabase,
    private findVenue?: (id: string) => { id: string; name: string } | undefined,
  ) {
    this.db = db;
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
    await this.db
      .prepare(
        'INSERT INTO shared_queues(id,revision,mutation_id,admin_hash,metadata,created_at,updated_at) VALUES(?,0,?,?,?,?,?)',
      )
      .bind(id, crypto.randomUUID(), await digest(adminToken), JSON.stringify(metadata), now, now)
      .run();
    const state: InternalState = {
      row: { id, revision: 0, mutation_id: '', admin_hash: '', metadata: JSON.stringify(metadata) },
      metadata,
      items: [],
    };
    return {
      token,
      adminToken,
      memberToken,
      memberId,
      adminMemberId: memberId,
      snapshot: project(state, await digest(memberToken)),
    };
  }
  private async load(id: string) {
    const results = await this.db.batch([
      this.db.prepare('SELECT * FROM shared_queues WHERE id=?').bind(id),
      this.db.prepare('SELECT value FROM shared_items WHERE queue_id=?').bind(id),
    ]);
    const row = results[0].results[0] as unknown as QueueRow | undefined;
    if (!row) throw new QueueError(404, 'Queue not found');
    return {
      row,
      metadata: JSON.parse(row.metadata) as Metadata,
      items: (results[1].results as { value: unknown }[]).map(
        (r) => JSON.parse(String(r.value)) as SharedItem,
      ),
    };
  }
  async resolveId(token: string) {
    const view = VIEW_TOKEN.exec(token);
    if (view) return view[1];
    if (!EDIT_TOKEN.test(token)) throw new QueueError(401, 'Invite required');
    return digest(token);
  }
  async get(token: string, auth: QueueHeaders = {}) {
    const state = await this.load(await this.resolveId(token)),
      view = VIEW_TOKEN.test(token);
    if (
      view &&
      (!state.metadata.viewTokenHash || state.metadata.viewTokenHash !== (await digest(token)))
    )
      throw new QueueError(403, 'This view invite is no longer valid');
    return project(state, view ? '' : await digest(auth.memberToken), view ? 'view' : 'edit');
  }
  private async mutate(
    token: string,
    auth: QueueHeaders,
    change: (
      state: InternalState,
      memberHash: string,
      adminHash: string,
    ) => Promise<{
      operations?: QueueOperation[];
      count?: number;
      notification?: StoredNotification;
      statements?: ((claim: string) => SQLPreparedStatement)[];
    } | void>,
  ) {
    assertEditable(token);
    const id = await this.resolveId(token),
      memberHash = await digest(auth.memberToken),
      adminHash = await digest(auth.adminToken);
    for (let attempt = 0; attempt < 6; attempt++) {
      const state = await this.load(id),
        before = state.row.revision;
      const result = (await change(state, memberHash, adminHash)) || {},
        operations = result.operations || [],
        count = result.count ?? 1;
      if (!count) return this.get(token, auth);
      const claim = crypto.randomUUID(),
        metadata = JSON.stringify(state.metadata);
      if (new TextEncoder().encode(metadata).length > 1500000)
        throw new QueueError(
          400,
          'This group has reached its saved-data limit; remove an old route first',
        );
      const changedIds = new Set(operations.map((o) => o.itemId)),
        changedItems = state.items.filter((i) => changedIds.has(i.id));
      const revision = before + count;
      const batch = await this.db.batch([
        this.db
          .prepare(
            'UPDATE shared_queues SET revision=?,mutation_id=?,metadata=?,updated_at=? WHERE id=? AND revision=?',
          )
          .bind(revision, claim, metadata, new Date().toISOString(), id, before),
        this.db
          .prepare(
            "INSERT INTO shared_items(queue_id,id,value) SELECT ?,json_extract(value,'$.id'),value FROM json_each(?) WHERE EXISTS(SELECT 1 FROM shared_queues WHERE id=? AND mutation_id=?) ON CONFLICT(queue_id,id) DO UPDATE SET value=excluded.value",
          )
          .bind(id, JSON.stringify(changedItems), id, claim),
        this.db
          .prepare(
            'INSERT OR IGNORE INTO shared_operations(queue_id,id) SELECT ?,value FROM json_each(?) WHERE EXISTS(SELECT 1 FROM shared_queues WHERE id=? AND mutation_id=?)',
          )
          .bind(id, JSON.stringify(operations.map((o) => o.id)), id, claim),
        ...(result.statements || []).map((make) => make(claim)),
        ...(result.notification
          ? [
              this.db
                .prepare(
                  "INSERT OR IGNORE INTO push_deliveries(id,queue_id,member_id,token,payload,next_attempt_at,expires_at) SELECT ?||':'||member_id||':'||token,queue_id,member_id,token,CASE language WHEN 'nb' THEN ? ELSE ? END,?,? FROM push_subscriptions WHERE queue_id=? AND member_id IN (SELECT value FROM json_each(?)) AND EXISTS(SELECT 1 FROM shared_queues WHERE id=? AND mutation_id=?)",
                )
                .bind(
                  result.notification.id,
                  JSON.stringify(pushMessage(result.notification, id, 'nb')),
                  JSON.stringify(pushMessage(result.notification, id, 'en')),
                  Date.now(),
                  Date.now() + 3600000,
                  id,
                  JSON.stringify(result.notification.recipientIds),
                  id,
                  claim,
                ),
            ]
          : []),
      ]);
      if (batch[0].meta.changes === 1) {
        state.row.revision = revision;
        return project(state, memberHash);
      }
    }
    throw new QueueError(409, 'Several friends changed the queue at once. Please retry.');
  }
  async apply(token: string, operations: unknown, auth: QueueHeaders = {}) {
    assertEditable(token);
    if (!Array.isArray(operations) || operations.length > 100 || !operations.every(validOperation))
      throw new QueueError(400, 'Invalid queue changes');
    return this.mutate(token, auth, async (state, memberHash) => {
      const requested = (operations as QueueOperation[]).map((op) => {
          const alias = state.metadata.memberAliases?.find(
            (a) => a.id === op.memberId && a.tokenHash === memberHash,
          );
          if (op.type === 'drink' && alias) return { ...op, memberId: alias.memberId };
          if (op.type === 'add' && op.item?.beerCounts) {
            const counts = { ...op.item.beerCounts };
            for (const a of state.metadata.memberAliases || [])
              if (a.tokenHash === memberHash && a.id in counts) {
                counts[a.memberId] = (counts[a.memberId] || 0) + counts[a.id];
                delete counts[a.id];
              }
            return { ...op, item: { ...op.item, beerCounts: counts } };
          }
          return op;
        }),
        already = await this.db
          .prepare(
            'SELECT id FROM shared_operations WHERE queue_id=? AND id IN(SELECT value FROM json_each(?))',
          )
          .bind(state.row.id, JSON.stringify(requested.map((o) => o.id)))
          .all<{ id: string }>(),
        seen = new Set(already.results.map((x) => x.id)),
        fresh = requested.filter((o) => {
          if (seen.has(o.id)) return false;
          seen.add(o.id);
          return true;
        });
      if (!fresh.length) return { count: 0 };
      const member = memberForHash(state, memberHash);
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
        { revision: state.row.revision, items: state.items } as QueueSnapshot,
        fresh,
      );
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
    const input = data as { name?: unknown };
    const name = cleanName(input?.name, 'Friend'),
      newToken = auth.memberToken || randomToken(),
      memberHash = await digest(newToken),
      newId = crypto.randomUUID();
    let memberId = '';
    await this.mutate(token, auth, async (state) => {
      const existing = memberForHash(state, memberHash);
      if (existing) {
        existing.name = name;
        memberId = existing.id;
        if (state.metadata.inactiveMembers?.some((x) => x.id === existing.id)) {
          state.metadata.inactiveMembers = state.metadata.inactiveMembers.filter(
            (x) => x.id !== existing.id,
          );
          state.metadata.members.push(existing);
          if (state.metadata.paymentRounds)
            state.metadata.paymentRounds = includeRoundMembers(
              state.metadata.paymentRounds,
              state.metadata.members.map((x) => x.id),
            );
        }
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
    return this.mutate(token, auth, async (state, memberHash) => {
      requireMember(state, memberHash);
      const input = (data || {}) as RoundPaymentAction;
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
    const input = data as {
      action?: string;
      venueId?: unknown;
      venueName?: unknown;
      roundId?: string;
      score?: number;
    };
    return this.mutate(token, auth, async (state, memberHash, adminHash) => {
      if (input.action === 'start') {
        requireAdmin(state, adminHash);
        if (
          !text(input.venueId, 120) ||
          !input.venueId ||
          !text(input.venueName, 200) ||
          !input.venueName
        )
          throw new QueueError(400, 'Bar required');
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
        requireAdmin(state, adminHash);
        round.status = 'revealed';
        return;
      }
      if (input.action !== 'vote') throw new QueueError(400, 'Unknown rating action');
      const me = requireMember(state, memberHash);
      if (round.status === 'revealed') throw new QueueError(409, 'This round is already revealed');
      if (!round.eligibleMemberIds.includes(me.id))
        throw new QueueError(403, 'You joined after this round started. Vote in the next round.');
      if (!Number.isInteger(input.score) || input.score! < 1 || input.score! > 5)
        throw new QueueError(400, 'Choose a whole-number score from1 to5');
      round.scores[me.id] = input.score!;
      if (round.eligibleMemberIds.every((id) => round.scores[id] !== undefined))
        round.status = 'revealed';
    });
  }
  async routes(token: string, data: unknown, auth: QueueHeaders = {}) {
    const input = data as { action?: string; id?: unknown; name?: unknown; plan?: unknown };
    return this.mutate(token, auth, async (state, memberHash) => {
      requireMember(state, memberHash);
      if (!text(input.id, 120) || !input.id) throw new QueueError(400, 'Route ID required');
      if (input.action === 'remove') {
        state.metadata.routes = state.metadata.routes.filter((x) => x.id !== input.id);
        return;
      }
      if (input.action !== 'save') throw new QueueError(400, 'Unknown route action');
      const name = cleanName(input.name);
      validatePlan(input.plan);
      const existing = state.metadata.routes.find((x) => x.id === input.id);
      if (!existing && state.metadata.routes.length >= 20)
        throw new QueueError(400, 'This queue can save up to20 routes');
      const route: SavedRoute = {
        id: input.id,
        name,
        plan: input.plan as Record<string, unknown>,
        createdAt: existing?.createdAt || new Date().toISOString(),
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
          new TextEncoder().encode('gautesbeercorner:view-invite:v1:' + token),
        ),
      ),
      secret = btoa(String.fromCharCode(...secretBytes))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
    const viewToken = 'view.' + id + '.' + secret,
      viewTokenHash = await digest(viewToken);
    await this.mutate(token, auth, async (state, memberHash) => {
      requireMember(state, memberHash);
      if (state.metadata.viewTokenHash === viewTokenHash) return { count: 0 };
      state.metadata.viewTokenHash = viewTokenHash;
    });
    return { viewToken };
  }
  private activeMember(state: InternalState, hash: string) {
    const member = requireMember(state, hash);
    if (!state.metadata.members.some((m) => m.id === member.id))
      throw new QueueError(403, 'Rejoin this group first');
    return member;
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
      revision: state.row.revision + 1,
      kind,
      memberId: member.id,
      memberName: member.name,
      venueId,
      venueName,
      createdAt: new Date().toISOString(),
      recipientIds: state.metadata.members.filter((m) => m.id !== member.id).map((m) => m.id),
    };
    state.metadata.notifications = [...(state.metadata.notifications || []), notification].slice(
      -50,
    );
    return notification;
  }
  async comeHere(token: string, auth: QueueHeaders = {}) {
    return this.mutate(token, auth, async (state, hash) => {
      const member = this.activeMember(state, hash),
        now = Date.now();
      if (!member.checkedInVenueId || !member.checkedInVenueName)
        throw new QueueError(400, 'Check in at a bar before inviting your group.');
      if (state.metadata.members.length < 2)
        throw new QueueError(400, 'Invite a friend to the group first.');
      if (now - (member.lastInviteAt || 0) < 60000)
        throw new QueueError(429, 'Wait a minute before inviting your group again.');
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
    const input = data as {
      action?: unknown;
      revision?: unknown;
      pushToken?: unknown;
      language?: unknown;
    } | null;
    return this.mutate(token, auth, async (state, hash) => {
      const member = this.activeMember(state, hash);
      if (input?.action === 'read') {
        if (
          !Number.isInteger(input.revision) ||
          Number(input.revision) < 0 ||
          Number(input.revision) > state.row.revision
        )
          throw new QueueError(400, 'Invalid notification revision');
        const revision = Math.max(member.notificationsReadRevision || 0, Number(input.revision));
        if (revision === member.notificationsReadRevision) return { count: 0 };
        member.notificationsReadRevision = revision;
        return;
      }
      if (input?.action !== 'subscribe' && input?.action !== 'unsubscribe')
        throw new QueueError(400, 'Unknown notification action');
      if (!validPushToken(input.pushToken)) throw new QueueError(400, 'Invalid push token');
      const id = state.row.id;
      // The mutation guard ties subscription changes to the successful CAS winner.
      const statement = (claim: string) =>
        input.action === 'subscribe'
          ? this.db
              .prepare(
                'INSERT INTO push_subscriptions(queue_id,member_id,token,language,updated_at) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM shared_queues WHERE id=? AND mutation_id=?) ON CONFLICT(queue_id,member_id,token) DO UPDATE SET language=excluded.language,updated_at=excluded.updated_at',
              )
              .bind(
                id,
                member.id,
                input.pushToken,
                input.language === 'nb' ? 'nb' : 'en',
                Date.now(),
                id,
                claim,
              )
          : this.db
              .prepare(
                'DELETE FROM push_subscriptions WHERE queue_id=? AND member_id=? AND token=? AND EXISTS(SELECT 1 FROM shared_queues WHERE id=? AND mutation_id=?)',
              )
              .bind(id, member.id, input.pushToken, id, claim);
      return {
        statements: [
          statement,
          ...(input.action === 'subscribe'
            ? [
                (claim: string) =>
                  this.db
                    .prepare(
                      'DELETE FROM push_subscriptions WHERE queue_id=? AND member_id=? AND token NOT IN (SELECT token FROM push_subscriptions WHERE queue_id=? AND member_id=? ORDER BY updated_at DESC,token LIMIT 5) AND EXISTS(SELECT 1 FROM shared_queues WHERE id=? AND mutation_id=?)',
                    )
                    .bind(id, member.id, id, member.id, id, claim),
              ]
            : []),
        ],
      };
    });
  }
  async presence(token: string, data: unknown, auth: QueueHeaders = {}) {
    return this.mutate(token, auth, async (state, memberHash) => {
      const member = this.activeMember(state, memberHash);
      const input = data as {
        venueId?: unknown;
        scope?: unknown;
        etaMinutes?: unknown;
        action?: unknown;
      } | null;
      if (
        input?.scope !== undefined &&
        input.scope !== 'member' &&
        input.scope !== 'group' &&
        input.scope !== 'travel' &&
        input.scope !== 'journey'
      )
        throw new QueueError(400, 'Unknown location setting');
      const personal = input?.scope === 'member',
        travel = input?.scope === 'travel',
        venueId = input?.venueId;
      if (input?.scope === 'journey') {
        const action = input.action;
        if (action === 'cancel') {
          if (member.travel?.venueId === state.metadata.travel?.venueId) delete member.travel;
          delete state.metadata.travel;
          return;
        }
        if (action !== 'travel' && action !== 'arrive')
          throw new QueueError(400, 'Choose a journey action');
        if (typeof venueId !== 'string') throw new QueueError(400, 'Choose a planned pub');
        const entries = state.items.filter((x) => !x.deleted && x.venueId === venueId);
        if (!entries.length) throw new QueueError(400, 'Choose a pub in tonight’s plan');
        const name = this.findVenue?.(venueId)?.name || entries[0].venue,
          now = Date.now();
        if (action === 'travel') {
          const minutes = input.etaMinutes;
          if (
            typeof minutes !== 'number' ||
            !Number.isInteger(minutes) ||
            minutes < 1 ||
            minutes > 240
          )
            throw new QueueError(400, 'Choose an arrival estimate between 1 and 240 minutes.');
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
      if (!text(venueId, 120) || !venueId) throw new QueueError(400, 'Choose a known venue');
      const known = this.findVenue?.(venueId);
      const item = known
        ? { venueId: known.id, venue: known.name }
        : state.items.find((x) => !x.deleted && x.venueId === venueId);
      if (!item) throw new QueueError(400, 'Choose a venue from the directory or plan');
      if (travel) {
        const minutes = input?.etaMinutes;
        if (
          typeof minutes !== 'number' ||
          !Number.isInteger(minutes) ||
          minutes < 1 ||
          minutes > 240
        )
          throw new QueueError(400, 'Choose an arrival estimate between 1 and 240 minutes.');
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
      if (personal && member.checkedInVenueId === item.venueId && !member.travel)
        return { count: 0 };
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
    });
  }
}
