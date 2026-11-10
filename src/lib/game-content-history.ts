import type { RuntimeOutcome, RuntimeRequest } from '@gaute/games-sdk/runtime';

/** Only reviewed prompt IDs, in oldest-to-newest order. No names or answers. */
export type GameContentHistory = Record<string, string[]>;
const ID = /^[a-z0-9-]{1,64}$/;
const MAX_IDS = 512;
const MAX_GAMES = 8;

/** Optional protocol carried in private game state, never in player views. */
function contentState(state: string) {
  try {
    const { content } = JSON.parse(state);
    if (
      content?.protocol !== 1 ||
      typeof content.restored !== 'boolean' ||
      !Array.isArray(content.seen) ||
      content.seen.length > MAX_IDS ||
      content.seen.some((id: unknown) => typeof id !== 'string' || !ID.test(id))
    )
      return null;
    return content as { protocol: 1; restored: boolean; seen: string[] };
  } catch {
    return null;
  }
}

/** Preserve history when opening another game, but bound its total size. */
export function rememberGameContent(
  history: GameContentHistory,
  slug: string,
  state: string,
): GameContentHistory {
  const content = contentState(state);
  if (!ID.test(slug) || !content) return history;
  const previous = history[slug];
  if (previous?.length === content.seen.length && previous.every((id, i) => id === content.seen[i]))
    return history;
  return Object.fromEntries(
    [
      ...Object.entries(history).filter(([key]) => key !== slug),
      [slug, [...new Set(content.seen)]],
    ].slice(-MAX_GAMES),
  );
}

/** Restore through a normal sandbox action before the host publishes any view. */
export function restoreGameContent(
  setup: RuntimeRequest,
  outcome: RuntimeOutcome,
  seen: string[],
): RuntimeRequest | null {
  if (
    setup.op !== 'setup' ||
    !outcome.ok ||
    'unsupported' in outcome ||
    outcome.ended !== undefined
  )
    return null;
  const content = contentState(outcome.state);
  if (!content || content.restored) return null;
  return {
    op: 'action',
    mode: setup.mode,
    players: setup.players,
    state: outcome.state,
    playerId: null,
    action: 'restoreContent',
    payload: { seen: seen.filter((id) => ID.test(id)).slice(-MAX_IDS) },
    seed: setup.seed,
  };
}
