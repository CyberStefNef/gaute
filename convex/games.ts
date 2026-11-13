import { GAME_LIMITS } from './gameLimits';
import {
  rememberGameContent,
  restoreGameContent,
  type GameContentHistory,
} from '../src/lib/game-content-history';
import { ConvexError, v, type ObjectType, type PropertyValidators } from 'convex/values';
import { makeFunctionReference } from 'convex/server';
import {
  action,
  internalMutation,
  internalQuery,
  query,
  type MutationCtx,
  type QueryCtx,
} from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { currentPerson } from './people';
import { SharedQueue } from './model';
import { QueueError } from './error';
import { assertPersonMayShare } from './sharingPolicy';
import { groupPrivacyPolicy } from './groupPrivacyPolicy';
import { GameFailure, runGame } from './gameSandbox';
import {
  FAILURE_LIMIT,
  FAILURE_WINDOW_MS,
  blockedGames,
  deleteGameSession,
  endGameSessions,
  findGame,
  findGameCode,
} from './gameModel';

// Group games for tonight's evening. Logic runs server-side in the sandbox; each
// player reads only their own view. See docs/games-platform.md.
//
// Clients call actions, each of which runs one internal mutation. A game that hits
// Convex's hard time or memory limit aborts the whole mutation, rolling back any
// record of it; the action survives and records the failure in a mutation of its own.
const PAYLOAD_BYTES = GAME_LIMITS.payloadBytes;
const ACTIONS_PER_SECOND = 10;
const ENDED_RETENTION_MS = 3600000;
const IDLE_RETENTION_MS = 12 * 3600000;

type Roster = Awaited<ReturnType<SharedQueue['gameRoster']>>;
type Session = Doc<'gameSessions'>;
type EndReason = NonNullable<Session['endedReason']>;
const group = { token: v.string(), memberToken: v.string() };
const inSession = { ...group, sessionId: v.id('gameSessions'), bundleHash: v.optional(v.string()) };
// Binds an operation to the profile that started it, like ownerMutation.
const owner = { expectedPersonId: v.optional(v.id('people')) };

async function membership(
  ctx: QueryCtx | MutationCtx,
  token: string,
  memberToken: string,
  expectedPersonId?: Id<'people'>,
) {
  const person = await currentPerson(ctx);
  if (expectedPersonId !== undefined && person._id !== expectedPersonId)
    throw new ConvexError('Identity changed. Reconnect explicitly.');
  let roster: Roster;
  try {
    roster = await new SharedQueue(ctx).gameRoster(token, memberToken);
  } catch (error) {
    if (error instanceof QueueError) throw new ConvexError(error.message);
    throw error;
  }
  if (roster.personId !== person._id) throw new ConvexError('Use your own group identity.');
  const me = roster.members.find((member) => member.id === roster.memberId)!;
  return { person, roster, me };
}

/** The group's session for tonight, if any. A group keeps at most one session. */
async function tonightSession(ctx: QueryCtx, roster: Roster) {
  const session = await ctx.db
    .query('gameSessions')
    .withIndex('group', (q) => q.eq('groupId', roster.groupId))
    .order('desc')
    .first();
  return !roster.closed && session?.eveningRevision === roster.eveningRevision ? session : null;
}

async function sessionFor(
  ctx: MutationCtx,
  roster: Roster,
  sessionId: Id<'gameSessions'>,
  bundleHash?: string,
) {
  const session = await ctx.db.get(sessionId);
  if (
    !session ||
    session.groupId !== roster.groupId ||
    session.eveningRevision !== roster.eveningRevision ||
    roster.closed ||
    (bundleHash !== undefined && session.bundleHash !== bundleHash)
  )
    throw new ConvexError('This game is no longer available.');
  return session;
}

const active = (session: Session) => session.players.filter((player) => !player.left);
const seedFor = (session: Session) => (session.seed + session.version * 7919) | 0;

/** Pending changes to one session inside a mutation. */
class Turn {
  views: Record<string, string> | undefined;
  constructor(
    private ctx: MutationCtx,
    public session: Session,
  ) {}
  end(reason: EndReason, result?: string) {
    this.session.status = 'ended';
    this.session.endedReason = reason;
    if (result !== undefined) this.session.result = result;
  }
  assignHost() {
    if (active(this.session).some((player) => player.memberId === this.session.hostMemberId))
      return;
    const next = active(this.session)[0];
    if (next) this.session.hostMemberId = next.memberId;
  }
  /** The pinned version's metadata, or null once it was updated or withdrawn. */
  async game() {
    const game = await findGame(this.ctx, this.session.game);
    return game?.hash === this.session.bundleHash ? game : null;
  }
  /** Ends a game whose pinned version is gone: replaced, or withdrawn altogether. */
  async gone() {
    const game = await findGame(this.ctx, this.session.game);
    this.end(game ? 'updated' : 'removed');
  }
  async run(request: Parameters<typeof runGame>[1]) {
    const code = await findGameCode(this.ctx, this.session.game, this.session.bundleHash);
    if (!code) {
      await this.gone();
      return null;
    }
    try {
      const outcome = await runGame(code.logic, request);
      const restore = restoreGameContent(
        request,
        outcome,
        this.session.contentHistory?.[this.session.game] ?? [],
      );
      return restore ? await runGame(code.logic, restore) : outcome;
    } catch (error) {
      if (!(error instanceof GameFailure)) throw error;
      console.error(`Game ${this.session.game} failed: ${error.message}`);
      this.end('failed');
      return null;
    }
  }
  apply(outcome: { state: string; views: Record<string, string>; ended?: string }) {
    this.session.state = outcome.state;
    this.session.contentHistory = rememberGameContent(
      this.session.contentHistory ?? {},
      this.session.game,
      outcome.state,
    );
    this.session.version += 1;
    this.views = outcome.views;
    if (outcome.ended !== undefined) this.end('finished', outcome.ended);
  }
  /** Removes players from the lobby, or lets the game react to them leaving play. */
  async leave(memberIds: string[]) {
    for (const memberId of memberIds) {
      const player = this.session.players.find((p) => p.memberId === memberId && !p.left);
      if (!player) continue;
      if (this.session.status === 'lobby') {
        this.session.players = this.session.players.filter((p) => p !== player);
        continue;
      }
      player.left = true;
      if (this.session.status !== 'playing') continue;
      const game = await this.game();
      const remaining = active(this.session).map((p) => p.handle);
      if (!game) {
        await this.gone();
        continue;
      }
      if (remaining.length < game.players.min) {
        this.end('players');
        continue;
      }
      const outcome = await this.run({
        op: 'leave',
        mode: 'phones',
        state: this.session.state!,
        players: remaining,
        playerId: player.handle,
        seed: seedFor(this.session),
      });
      if (!outcome) continue;
      if (!outcome.ok || 'unsupported' in outcome) this.end('players');
      else this.apply(outcome);
    }
    this.assignHost();
  }
  /** Players who left tonight or the group since their last action leave the game too. */
  async reconcile(roster: Roster) {
    const playing = new Set(roster.members.filter((m) => m.playing).map((m) => m.id));
    await this.leave(
      active(this.session)
        .map((player) => player.memberId)
        .filter((id) => !playing.has(id)),
    );
  }
  async commit() {
    const session = this.session;
    if (session.status === 'lobby' && !session.players.length) {
      await deleteGameSession(this.ctx, session);
      return;
    }
    const { _id, _creationTime, ...fields } = session;
    await this.ctx.db.replace(_id, { ...fields, updatedAt: Date.now() });
    // Only current players keep a view; unchanged views are not rewritten, so
    // their subscriptions stay quiet.
    const players = new Set(active(session).map((player) => player.handle));
    const pending = new Map(Object.entries(this.views ?? {}));
    for (const row of await this.ctx.db
      .query('gameViews')
      .withIndex('session', (q) => q.eq('sessionId', _id))
      .collect()) {
      const view = pending.get(row.handle);
      pending.delete(row.handle);
      if (!players.has(row.handle)) await this.ctx.db.delete(row._id);
      else if (view !== undefined && view !== row.view)
        await this.ctx.db.patch(row._id, { view, version: session.version });
    }
    for (const [handle, view] of pending)
      if (players.has(handle))
        await this.ctx.db.insert('gameViews', {
          sessionId: _id,
          handle,
          version: session.version,
          view,
        });
  }
}

/** Published games (from github.com/CyberStefNef/gaute-games), without their code. */
export const catalogue = query({
  args: { scene3d: v.optional(v.boolean()) },
  handler: async (ctx, { scene3d }) => {
    const blocked = blockedGames();
    const suspended = new Set(
      (await ctx.db.query('gameFailures').collect())
        .filter((row) => row.suspendedAt !== undefined)
        .map((row) => `${row.slug}:${row.hash}`),
    );
    return (await ctx.db.query('gameBundles').collect())
      .filter(
        (game) =>
          !blocked.has(game.slug) &&
          !suspended.has(`${game.slug}:${game.hash}`) &&
          (!game.requiresScene3d || scene3d === true),
      )
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(({ slug, name, description, players, modes, howToPlay, icon, translations }) => ({
        slug,
        name,
        description,
        players,
        modes,
        howToPlay,
        icon,
        translations,
      }));
  },
});

/**
 * A game's current logic and sandboxed client page, for rendering and for on-device
 * play. The hash identifies the version a session pins. Published games are open source.
 */
export const bundle = query({
  args: { game: v.string(), scene3d: v.optional(v.boolean()) },
  handler: async (ctx, { game: slug, scene3d }) => {
    const game = await findGame(ctx, slug);
    if (game?.requiresScene3d && scene3d !== true) return null;
    const code = await findGameCode(ctx, slug);
    return code ? { hash: code.hash, logic: code.logic, client: code.client } : null;
  },
});

/** Tonight's game for this member: roster, own role and own view only. */
export const current = query({
  args: { ...group, scene3d: v.optional(v.boolean()) },
  handler: async (ctx, { token, memberToken, scene3d }) => {
    const { person, roster, me } = await membership(ctx, token, memberToken);
    const session = await tonightSession(ctx, roster);
    if (!session) return null;
    const game = await findGame(ctx, session.game);
    const privacy = await groupPrivacyPolicy(ctx, roster.groupId, roster.memberId, person._id);
    const members = new Map(roster.members.map((member) => [member.id, member]));
    const mine = session.players.find(
      (player) => player.memberId === roster.memberId && !player.left,
    );
    const view =
      mine &&
      (await ctx.db
        .query('gameViews')
        .withIndex('session', (q) => q.eq('sessionId', session._id).eq('handle', mine.handle))
        .unique());
    return {
      id: session._id,
      game: session.game,
      bundle: session.bundleHash,
      status: session.status,
      // Whether the game began; a lobby that ended never had a view.
      started: session.state !== undefined,
      version: session.version,
      endedReason: session.endedReason ?? null,
      result: session.result === undefined ? null : (JSON.parse(session.result) as unknown),
      you: mine?.handle ?? null,
      host: session.hostMemberId === roster.memberId,
      canJoin:
        (!game?.requiresScene3d || scene3d === true) &&
        session.status === 'lobby' &&
        me.playing &&
        !mine &&
        session.players.length < (game?.players.max ?? 0),
      players: session.players.map((player) => {
        const member = members.get(player.memberId);
        const visible = Boolean(member && !member.blocked && privacy.identityVisible(member.id));
        return {
          handle: player.handle,
          memberId: visible ? player.memberId : null,
          name: visible ? member!.name : null,
          host: player.memberId === session.hostMemberId,
          left: player.left,
          you: player.memberId === roster.memberId,
        };
      }),
      view: view ? (JSON.parse(view.view) as unknown) : null,
    };
  },
});

/** Opens a lobby for tonight. */
export const openNow = internalMutation({
  args: {
    ...group,
    ...owner,
    game: v.string(),
    locale: v.string(),
    scene3d: v.optional(v.boolean()),
  },
  handler: async (ctx, { token, memberToken, expectedPersonId, game: slug, locale, scene3d }) => {
    const { person, roster, me } = await membership(ctx, token, memberToken, expectedPersonId);
    assertPersonMayShare(person);
    if (!me.playing) throw new ConvexError('Join tonight to play.');
    const game = await findGame(ctx, slug);
    if (!game) throw new ConvexError('This game is not available.');
    if (game.requiresScene3d && scene3d !== true)
      throw new ConvexError('Update Gaute to play this game.');
    if (!game.modes.includes('phones')) throw new ConvexError('This game is played on one phone.');
    if (!/^[a-z]{2}$/.test(locale)) throw new ConvexError('Unsupported language.');
    let contentHistory: GameContentHistory = {};
    for (const session of await ctx.db
      .query('gameSessions')
      .withIndex('group', (q) => q.eq('groupId', roster.groupId))
      .take(20)) {
      if (session.eveningRevision === roster.eveningRevision && session.status !== 'ended') {
        // A lobby or game whose players all left tonight no longer blocks a new one.
        const turn = new Turn(ctx, session);
        await turn.reconcile(roster);
        if (turn.session.status !== 'ended' && active(turn.session).length)
          throw new ConvexError('A game is already open. Join it or end it first.');
      }
      if (session.eveningRevision === roster.eveningRevision)
        contentHistory = session.contentHistory ?? contentHistory;
      await deleteGameSession(ctx, session);
    }
    return ctx.db.insert('gameSessions', {
      groupId: roster.groupId,
      eveningRevision: roster.eveningRevision,
      game: game.slug,
      bundleHash: game.hash,
      locale,
      contentHistory,
      status: 'lobby',
      hostMemberId: roster.memberId,
      players: [
        { memberId: roster.memberId, handle: 'p1', left: false, windowStart: 0, windowCount: 0 },
      ],
      seed: Math.floor(Math.random() * 2 ** 31),
      version: 0,
      updatedAt: Date.now(),
    });
  },
});

export const joinNow = internalMutation({
  args: { ...inSession, ...owner, scene3d: v.optional(v.boolean()) },
  handler: async (
    ctx,
    { token, memberToken, expectedPersonId, sessionId, bundleHash, scene3d },
  ) => {
    const { person, roster, me } = await membership(ctx, token, memberToken, expectedPersonId);
    assertPersonMayShare(person);
    if (!me.playing) throw new ConvexError('Join tonight to play.');
    const turn = new Turn(ctx, await sessionFor(ctx, roster, sessionId, bundleHash));
    await turn.reconcile(roster);
    const session = turn.session;
    const game = await turn.game();
    if (session.status !== 'lobby') throw new ConvexError('This game has already started.');
    if (session.players.some((player) => player.memberId === roster.memberId)) return null;
    if (!game) throw new ConvexError('This game is no longer available.');
    if (game.requiresScene3d && scene3d !== true)
      throw new ConvexError('Update Gaute to play this game.');
    if (session.players.length >= game.players.max) throw new ConvexError('This game is full.');
    const handles = new Set(session.players.map((player) => player.handle));
    let n = session.players.length + 1;
    while (handles.has(`p${n}`)) n++;
    session.players.push({
      memberId: roster.memberId,
      handle: `p${n}`,
      left: false,
      windowStart: 0,
      windowCount: 0,
    });
    await turn.commit();
    return null;
  },
});

export const startNow = internalMutation({
  args: { ...inSession, ...owner },
  handler: async (ctx, { token, memberToken, expectedPersonId, sessionId, bundleHash }) => {
    const { person, roster } = await membership(ctx, token, memberToken, expectedPersonId);
    assertPersonMayShare(person);
    const turn = new Turn(ctx, await sessionFor(ctx, roster, sessionId, bundleHash));
    await turn.reconcile(roster);
    const session = turn.session;
    if (session.status !== 'lobby') throw new ConvexError('This game has already started.');
    if (session.hostMemberId !== roster.memberId) throw new ConvexError('Only the host can start.');
    const game = await turn.game();
    if (game && session.players.length < game.players.min)
      throw new ConvexError('More players are needed to start.');
    session.status = 'playing';
    const outcome = await turn.run({
      op: 'setup',
      mode: 'phones',
      players: active(session).map((player) => player.handle),
      locale: session.locale,
      seed: seedFor(session),
    });
    if (outcome?.ok && !('unsupported' in outcome)) turn.apply(outcome);
    else if (outcome) turn.end('failed');
    await turn.commit();
    return null;
  },
});

export const actNow = internalMutation({
  args: { ...inSession, ...owner, action: v.string(), payload: v.optional(v.any()) },
  handler: async (
    ctx,
    { token, memberToken, expectedPersonId, sessionId, bundleHash, action, payload },
  ) => {
    const { person, roster } = await membership(ctx, token, memberToken, expectedPersonId);
    assertPersonMayShare(person);
    if (action === 'restoreContent') return { ok: false as const, reason: 'Game over' };
    if (!/^[A-Za-z][\w-]{0,63}$/.test(action)) throw new ConvexError('Unknown action.');
    let encoded: string | undefined;
    try {
      encoded = JSON.stringify(payload ?? null);
    } catch {
      encoded = undefined;
    }
    if (!encoded || new TextEncoder().encode(encoded).length > PAYLOAD_BYTES)
      throw new ConvexError('This action is too large.');
    const turn = new Turn(ctx, await sessionFor(ctx, roster, sessionId, bundleHash));
    await turn.reconcile(roster);
    const session = turn.session;
    const player = active(session).find((p) => p.memberId === roster.memberId);
    if (session.status !== 'playing' || !player) {
      await turn.commit();
      return { ok: false as const, reason: 'This game is not running for you.' };
    }
    const now = Date.now();
    if (now - player.windowStart >= 1000) {
      player.windowStart = now;
      player.windowCount = 0;
    }
    if (++player.windowCount > ACTIONS_PER_SECOND) throw new ConvexError('Slow down a little.');
    const outcome = await turn.run({
      op: 'action',
      mode: 'phones',
      state: session.state!,
      players: active(session).map((p) => p.handle),
      playerId: player.handle,
      action,
      payload: JSON.parse(encoded),
      seed: seedFor(session),
    });
    if (outcome && !outcome.ok) {
      await turn.commit();
      return { ok: false as const, reason: outcome.reason };
    }
    if (outcome && !('unsupported' in outcome)) turn.apply(outcome);
    await turn.commit();
    return outcome
      ? { ok: true as const, version: session.version }
      : { ok: false as const, reason: 'This game has ended.' };
  },
});

export const leaveNow = internalMutation({
  args: { ...inSession, ...owner },
  handler: async (ctx, { token, memberToken, expectedPersonId, sessionId, bundleHash }) => {
    const { roster } = await membership(ctx, token, memberToken, expectedPersonId);
    const turn = new Turn(ctx, await sessionFor(ctx, roster, sessionId, bundleHash));
    await turn.leave([roster.memberId]);
    await turn.reconcile(roster);
    await turn.commit();
    return null;
  },
});

export const endNow = internalMutation({
  args: { ...inSession, ...owner },
  handler: async (ctx, { token, memberToken, expectedPersonId, sessionId, bundleHash }) => {
    const { roster } = await membership(ctx, token, memberToken, expectedPersonId);
    const turn = new Turn(ctx, await sessionFor(ctx, roster, sessionId, bundleHash));
    await turn.reconcile(roster);
    const session = turn.session;
    if (session.status === 'ended') return null;
    if (!active(session).some((player) => player.memberId === roster.memberId))
      throw new ConvexError('Only players can end this game.');
    if (session.hostMemberId !== roster.memberId)
      throw new ConvexError('Only the host can end the game.');
    turn.end('host');
    await turn.commit();
    return null;
  },
});

/**
 * The session an operation may run game code in, and the version it runs: the
 * named session, or (when opening) tonight's unfinished one. Captured before the
 * operation so a failure is charged to that session and version only.
 */
export const pinned = internalQuery({
  args: {
    ...group,
    ...owner,
    sessionId: v.optional(v.id('gameSessions')),
    bundleHash: v.optional(v.string()),
  },
  handler: async (ctx, { token, memberToken, expectedPersonId, sessionId, bundleHash }) => {
    const { roster } = await membership(ctx, token, memberToken, expectedPersonId);
    const session = sessionId ? await ctx.db.get(sessionId) : await tonightSession(ctx, roster);
    return session &&
      session.groupId === roster.groupId &&
      (bundleHash !== undefined ? session.bundleHash === bundleHash : session.status !== 'ended')
      ? { sessionId: session._id, game: session.game, hash: session.bundleHash }
      : null;
  },
});

/**
 * Records a hard failure: the operation aborted outside the sandbox's own limits
 * (usually Convex's time limit), so its mutation rolled back. The session it ran
 * in ends, and a version that fails repeatedly is suspended until a new one is
 * published.
 */
export const failed = internalMutation({
  args: {
    ...group,
    ...owner,
    sessionId: v.id('gameSessions'),
    game: v.string(),
    hash: v.string(),
  },
  handler: async (ctx, { token, memberToken, expectedPersonId, sessionId, game, hash }) => {
    const { roster } = await membership(ctx, token, memberToken, expectedPersonId);
    // The version is charged even when its session was ended or replaced since.
    const session = await ctx.db.get(sessionId);
    if (session && (session.groupId !== roster.groupId || session.game !== game)) return;
    if (session && session.status !== 'ended' && session.bundleHash === hash) {
      const turn = new Turn(ctx, session);
      turn.end('failed');
      await turn.commit();
    }
    const now = Date.now();
    const row = await ctx.db
      .query('gameFailures')
      .withIndex('slug', (q) => q.eq('slug', game))
      .unique();
    const failedAt = [
      ...(row?.hash === hash ? row.failedAt : []).filter((at) => at > now - FAILURE_WINDOW_MS),
      now,
    ];
    const suspendedAt =
      row?.hash === hash && row.suspendedAt !== undefined
        ? row.suspendedAt
        : failedAt.length >= FAILURE_LIMIT
          ? now
          : undefined;
    const record = { slug: game, hash, failedAt, ...(suspendedAt ? { suspendedAt } : {}) };
    if (row) await ctx.db.replace(row._id, record);
    else await ctx.db.insert('gameFailures', record);
    console.error(`Game ${game} failed hard (${failedAt.length} in the last hour).`);
    if (suspendedAt === now) {
      console.error(`Game ${game} is suspended until a new version is published.`);
      await endGameSessions(ctx, game, 'failed');
    }
  },
});

// Convex retries write conflicts; one that still fails is not the game's fault.
const conflict = (error: unknown) =>
  error instanceof Error && /changed while this mutation was being run/.test(error.message);

type Credentials = ObjectType<typeof group> & {
  expectedPersonId?: Id<'people'>;
  sessionId?: Id<'gameSessions'>;
  bundleHash?: string;
};
const pinnedRef = makeFunctionReference<
  'query',
  Credentials,
  { sessionId: Id<'gameSessions'>; game: string; hash: string } | null
>('games:pinned');
const failedRef = makeFunctionReference<
  'mutation',
  Credentials & { sessionId: Id<'gameSessions'>; game: string; hash: string }
>('games:failed');

/**
 * A client operation: an action that runs the named internal mutation and records
 * a hard failure against the session and version it ran. Usage:
 * `guarded<Result>('actNow')(args)`.
 */
const guarded =
  <Result>(name: string) =>
  <Args extends typeof group & PropertyValidators>(args: Args) => {
    const run = makeFunctionReference<'mutation', Record<string, unknown>, Result>(`games:${name}`);
    return action({
      args: { ...args, ...owner },
      handler: async (ctx, input): Promise<Result> => {
        const { token, memberToken, expectedPersonId, sessionId, bundleHash } =
          input as Credentials;
        const credentials = {
          token,
          memberToken,
          ...(expectedPersonId ? { expectedPersonId } : {}),
        };
        // Modern clients pin the immutable bundle in the mutation itself. Only
        // failures need the extra read; older clients keep their original fence.
        let target =
          sessionId && bundleHash !== undefined
            ? undefined
            : await ctx.runQuery(pinnedRef, {
                ...credentials,
                ...(sessionId ? { sessionId } : {}),
              });
        try {
          return await ctx.runMutation(run, input);
        } catch (error) {
          if (error instanceof ConvexError || conflict(error)) throw error;
          if (target === undefined)
            target = await ctx.runQuery(pinnedRef, { ...credentials, sessionId, bundleHash });
          if (!target) throw error;
          await ctx.runMutation(failedRef, { ...credentials, ...target });
          throw new ConvexError('This game stopped working.');
        }
      },
    });
  };

/** Opens a lobby for tonight. Joining a game shares your group name with its players. */
export const open = guarded<Id<'gameSessions'>>('openNow')({
  ...group,
  game: v.string(),
  locale: v.string(),
  scene3d: v.optional(v.boolean()),
});
export const join = guarded<null>('joinNow')({ ...inSession, scene3d: v.optional(v.boolean()) });
export const start = guarded<null>('startNow')(inSession);
/** One player action. A rejected action returns its reason and changes nothing. */
export const act = guarded<{ ok: true; version: number } | { ok: false; reason: string }>('actNow')(
  {
    ...inSession,
    action: v.string(),
    payload: v.optional(v.any()),
  },
);
export const leave = guarded<null>('leaveNow')(inSession);
/** The host ends the game for everyone. Hosting passes on when the host leaves. */
export const end = guarded<null>('endNow')(inSession);

/** Deletes finished games after an hour and any game idle for twelve hours. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const expired = [
      ...(await ctx.db
        .query('gameSessions')
        .withIndex('status', (q) =>
          q.eq('status', 'ended').lt('updatedAt', now - ENDED_RETENTION_MS),
        )
        .take(50)),
      ...(await ctx.db
        .query('gameSessions')
        .withIndex('updated', (q) => q.lt('updatedAt', now - IDLE_RETENTION_MS))
        .take(50)),
    ];
    const done = new Set<string>();
    for (const session of expired)
      if (!done.has(session._id)) {
        done.add(session._id);
        await deleteGameSession(ctx, session);
      }
  },
});
