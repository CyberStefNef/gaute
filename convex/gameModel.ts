import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';

/** A published game's metadata, or null when it is not (or no longer) published. */
export function findGame(ctx: Pick<QueryCtx, 'db'>, slug: string) {
  return ctx.db
    .query('gameBundles')
    .withIndex('slug', (q) => q.eq('slug', slug))
    .unique();
}

/** A game's logic and client, only for the exact version a session pinned. */
export async function findGameCode(ctx: Pick<QueryCtx, 'db'>, slug: string, hash: string) {
  const code = await ctx.db
    .query('gameBundleCode')
    .withIndex('slug', (q) => q.eq('slug', slug))
    .unique();
  return code?.hash === hash ? code : null;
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
