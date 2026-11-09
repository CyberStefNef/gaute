import type { FunctionReturnType } from 'convex/server';
import type { api } from '../../convex/_generated/api';

export type CatalogueGame = FunctionReturnType<typeof api.games.catalogue>[number];

/** English source copy for each play mode; translate with t(). */
export const MODE_LABELS = {
  phones: 'Everyone on their own phone',
  pass: 'Pass one phone around',
  shared: 'One phone for everyone',
} as const;

/** English source copy for why a game ended; translate with t(). */
export const END_REASONS: Record<string, string> = {
  finished: 'Game over',
  host: 'The host ended the game.',
  players: 'Too few players are left.',
  updated: 'This game was updated. Start it again.',
  removed: 'This game is no longer available.',
  failed: 'This game stopped working.',
};

/** Why a game ended, as English source copy. */
export const endMessage = (reason: string | null) =>
  END_REASONS[reason ?? 'finished'] ?? END_REASONS.finished;
