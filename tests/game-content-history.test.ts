import test from 'node:test';
import type { RuntimeRequest } from '@gaute/games-sdk/runtime';
import assert from 'node:assert/strict';
import { rememberGameContent, restoreGameContent } from '../src/lib/game-content-history';

const state = (seen: unknown = [], restored = false) =>
  JSON.stringify({ content: { protocol: 1, restored, seen } });
const setup: RuntimeRequest = {
  op: 'setup',
  mode: 'shared',
  players: ['p1', 'p2'],
  locale: 'en',
  seed: 7,
};

test('local rematch history keeps only bounded prompt IDs and leaves legacy games alone', () => {
  let history = {};
  for (let i = 0; i < 12; i++)
    history = rememberGameContent(history, `game-${i}`, state(['prompt-a', 'prompt-b']));
  assert.equal(Object.keys(history).length, 8);
  assert.equal(rememberGameContent(history, 'game-11', state(['prompt-a', 'prompt-b'])), history);
  assert.equal('game-0' in history, false);
  assert.equal(rememberGameContent(history, 'legacy', '{}'), history);
  for (const invalid of [null, ['private answer with spaces'], Array(513).fill('prompt-a'), [13]])
    assert.equal(rememberGameContent(history, 'bad', state(invalid)), history);
  const outcome = { ok: true, state: state(), views: {} } as const;
  assert.deepEqual(restoreGameContent(setup, outcome, ['prompt-a']), {
    op: 'action',
    mode: 'shared',
    players: ['p1', 'p2'],
    playerId: null,
    state: outcome.state,
    action: 'restoreContent',
    payload: { seen: ['prompt-a'] },
    seed: 7,
  });
  assert.equal(restoreGameContent(setup, { ok: true, state: '{}', views: {} }, []), null);
  assert.equal(
    restoreGameContent(setup, { ok: true, state: state([], true), views: {} }, []),
    null,
  );
  assert.equal(restoreGameContent(setup, { ok: false, reason: 'failed' }, []), null);
});
