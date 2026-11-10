import type { RuntimeOutcome } from '@gaute/games-sdk/runtime';
import { GAME_LIMITS } from '../../convex/gameLimits';

/** Enforce the same output budgets for local pass/shared play as the server. */
export function checkGameRuntimeOutcome(outcome: RuntimeOutcome): RuntimeOutcome {
  if (!outcome.ok || 'unsupported' in outcome) return outcome;
  const bytes = (value: string) => new TextEncoder().encode(value).length;
  if (bytes(outcome.state) > GAME_LIMITS.stateBytes)
    throw Error('Game state exceeds its size limit');
  for (const view of Object.values(outcome.views))
    if (bytes(view) > GAME_LIMITS.viewBytes) throw Error('A player view exceeds its size limit');
  if (outcome.ended !== undefined && bytes(outcome.ended) > GAME_LIMITS.resultBytes)
    throw Error('The game result exceeds its size limit');
  return outcome;
}
