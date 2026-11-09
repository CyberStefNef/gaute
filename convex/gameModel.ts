import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';

type Db = Pick<QueryCtx, 'db'>;

/** Slugs withheld in an emergency (GAUTE_GAMES_BLOCKED), effective immediately. */
export const blockedGames = () =>
  new Set(
    (process.env.GAUTE_GAMES_BLOCKED ?? '')
      .split(',')
      .map((slug) => slug.trim())
      .filter(Boolean),
  );
/** The block list as recorded with an imported catalogue. */
export const blockedList = () => [...blockedGames()].sort().join(',');

// A version that hit the platform's hard limits this often within the window is
// suspended until a new version is published (see games.ts `failed`).
export const FAILURE_LIMIT = 3;
export const FAILURE_WINDOW_MS = 3600000;

/** Whether this exact version was suspended after repeated hard failures. */
async function suspended(ctx: Db, slug: string, hash: string) {
  const failures = await ctx.db
    .query('gameFailures')
    .withIndex('slug', (q) => q.eq('slug', slug))
    .unique();
  return failures?.hash === hash && failures.suspendedAt !== undefined;
}

/** A playable game's metadata, or null when it is unpublished, blocked or suspended. */
export async function findGame(ctx: Db, slug: string) {
  if (blockedGames().has(slug)) return null;
  const game = await ctx.db
    .query('gameBundles')
    .withIndex('slug', (q) => q.eq('slug', slug))
    .unique();
  return game && !(await suspended(ctx, slug, game.hash)) ? game : null;
}

/** A playable game's logic and client, optionally only for the version a session pinned. */
export async function findGameCode(ctx: Db, slug: string, hash?: string) {
  if (blockedGames().has(slug)) return null;
  const code = await ctx.db
    .query('gameBundleCode')
    .withIndex('slug', (q) => q.eq('slug', slug))
    .unique();
  if (!code || (hash !== undefined && code.hash !== hash)) return null;
  return (await suspended(ctx, slug, code.hash)) ? null : code;
}

/**
 * Ends a game's running sessions at once when its version changes or it is
 * withdrawn, so players see why instead of waiting for their next action.
 */
export async function endGameSessions(
  ctx: MutationCtx,
  slug: string,
  reason: 'updated' | 'removed' | 'failed',
  keepHash?: string,
) {
  for (const status of ['lobby', 'playing'] as const)
    for (const session of await ctx.db
      .query('gameSessions')
      .withIndex('game', (q) => q.eq('game', slug).eq('status', status))
      .collect()) {
      if (session.bundleHash === keepHash) continue;
      // A lobby has no state yet, so it simply moves to the new version.
      if (status === 'lobby' && keepHash !== undefined)
        await ctx.db.patch(session._id, { bundleHash: keepHash, updatedAt: Date.now() });
      else
        await ctx.db.patch(session._id, {
          status: 'ended',
          endedReason: reason,
          updatedAt: Date.now(),
        });
    }
}

export async function deleteGameSession(ctx: MutationCtx, session: Doc<'gameSessions'>) {
  for (const view of await ctx.db
    .query('gameViews')
    .withIndex('session', (q) => q.eq('sessionId', session._id))
    .collect())
    await ctx.db.delete(view._id);
  await ctx.db.delete(session._id);
}

/**
 * Member data deletion: remove every game session the member played in, or all of
 * the group's sessions when the group is being erased. A group keeps at most one
 * session (opening a game replaces the previous one), so this stays small.
 */
export async function deleteMemberGames(
  ctx: MutationCtx,
  groupId: Id<'groups'>,
  memberId: string,
  wholeGroup: boolean,
) {
  for (const session of await ctx.db
    .query('gameSessions')
    .withIndex('group', (q) => q.eq('groupId', groupId))
    .take(20))
    if (wholeGroup || session.players.some((player) => player.memberId === memberId))
      await deleteGameSession(ctx, session);
}
