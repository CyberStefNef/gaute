import { createHash } from 'node:crypto';
import type { CatalogueGame } from '../../convex/gameCatalogueParse';

// A synthetic hidden-role game for platform tests. Real games and their rule
// tests live in github.com/CyberStefNef/gaute-games.
export const fixtureLogic = `__gaute.defineGame({
  setup: ({ players, random }) => ({ players, spy: players[Math.floor(random() * players.length)], word: 'Lantern', phase: 'clues', votes: {} }),
  actions: {
    startVote: (s) => { if (s.phase !== 'clues') __gaute.invalid('Voting has already started.'); s.phase = 'vote'; },
    vote: (s, { playerId, payload }) => {
      if (s.phase !== 'vote' || !playerId) __gaute.invalid('Voting is not open.');
      s.votes[playerId] = payload && payload.target;
      if (s.players.every((p) => s.votes[p])) s.phase = 'reveal';
    },
    reveal: (s) => { if (s.phase !== 'vote') __gaute.invalid('Voting is not open.'); s.phase = 'reveal'; },
  },
  playerLeft: (s, { playerId }) => { s.players = s.players.filter((p) => p !== playerId); delete s.votes[playerId]; },
  view: (s, p) => ({
    phase: s.phase,
    role: p === null ? null : p === s.spy ? 'imposter' : 'crew',
    word: p === null || p === s.spy ? null : s.word,
    reveal: s.phase === 'reveal' ? { imposter: s.spy } : null,
  }),
});`;

export function fixtureGame(overrides: Partial<CatalogueGame> = {}): CatalogueGame {
  const game = {
    slug: 'secret-word',
    name: 'Secret Word',
    description: 'A synthetic hidden-role game for tests.',
    players: { min: 3, max: 8 },
    modes: ['phones'] as CatalogueGame['modes'],
    howToPlay: ['Find the player without the word.'],
    icon: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" rx="24" fill="#6A0DAD"/></svg>',
    translations: {},
    logic: fixtureLogic,
    client: { script: 'document.body.textContent = "fixture";', style: '' },
    ...overrides,
  };
  const hash = createHash('sha256')
    .update([game.logic, game.client.script, game.client.style].join('\0'))
    .digest('hex');
  return { ...game, hash: overrides.hash ?? hash };
}
