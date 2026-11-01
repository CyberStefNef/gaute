import assert from 'node:assert/strict';
import test from 'node:test';
import { ghostControlState } from '../src/components/social-privacy-state';
import type { PrivacyQueueState } from '../src/lib/social-privacy-queue';

const now = Date.UTC(2026, 9, 23, 20);
const off = { mode: 'off' as const, until: null, timeZone: 'Europe/Oslo', privacyRevision: 2 };
const tonight = {
  ...off,
  mode: 'tonight' as const,
  until: Date.UTC(2026, 9, 24, 4),
  privacyRevision: 3,
};
const indefinite = { ...off, mode: 'indefinite' as const, privacyRevision: 4 };
const privacy: PrivacyQueueState = { ready: true, pending: [], saving: false, error: '' };
const defaults = {
  server: off,
  cached: null,
  privacy,
  now,
  connected: true,
  canQueue: true,
  busy: false,
  queryError: '',
};

test('off defaults to a restrictive action and an acknowledged active mode can be switched off', () => {
  assert.equal(ghostControlState(defaults).active, false);
  const active = ghostControlState({ ...defaults, server: tonight });
  assert.equal(active.mode, 'tonight');
  assert.equal(active.until, tonight.until);
  assert.equal(active.canTurnOff, true);
});
test('newer cached revision wins over a stale query and retains indefinite mode', () => {
  const state = ghostControlState({ ...defaults, cached: indefinite });
  assert.equal(state.mode, 'indefinite');
  assert.equal(state.until, null);
  assert.equal(state.latest?.privacyRevision, 4);
});
test('acknowledged off wins over older cached active state', () => {
  const state = ghostControlState({
    ...defaults,
    server: { ...off, privacyRevision: 5 },
    cached: indefinite,
  });
  assert.equal(state.active, false);
});
test('offline restriction has the original exact expiry and timezone, and cannot be disabled', () => {
  const state = ghostControlState({
    ...defaults,
    connected: false,
    server: undefined,
    privacy: {
      ...privacy,
      pending: [
        { operationId: 'offline', mode: 'tonight', occurredAt: now, timeZone: 'Asia/Tokyo' },
      ],
    },
  });
  assert.equal(state.active, true);
  assert.equal(state.until, Date.UTC(2026, 9, 23, 21));
  assert.equal(state.timeZone, 'Asia/Tokyo');
  assert.equal(state.canTurnOff, false);
});
test('unacknowledged work, loading, failures, and offline mode all prevent privacy relaxation', () => {
  for (const update of [
    { privacy: { ...privacy, ready: false } },
    { privacy: { ...privacy, saving: true } },
    {
      privacy: {
        ...privacy,
        pending: [
          {
            operationId: 'stop',
            mode: 'stop-intent' as const,
            occurredAt: now,
            timeZone: 'Europe/Oslo',
            targetOperationId: 'intent',
          },
        ],
      },
    },
    { busy: true },
    { connected: false },
    { server: undefined },
    { queryError: 'Unavailable' },
  ])
    assert.equal(ghostControlState({ ...defaults, server: tonight, ...update }).canTurnOff, false);
});
test('a pending shorter night never shortens acknowledged visibility protection', () => {
  const state = ghostControlState({
    ...defaults,
    server: tonight,
    privacy: {
      ...privacy,
      pending: [
        { operationId: 'shorter', mode: 'tonight', occurredAt: now, timeZone: 'Asia/Tokyo' },
      ],
    },
  });
  assert.equal(state.until, tonight.until);
  assert.equal(state.timeZone, 'Europe/Oslo');
  assert.equal(state.canTurnOff, false);
});
test('pending indefinite mode remains active regardless of expired cached night', () => {
  const state = ghostControlState({
    ...defaults,
    server: { ...tonight, until: now - 1 },
    privacy: {
      ...privacy,
      pending: [
        { operationId: 'forever', mode: 'indefinite', occurredAt: now, timeZone: 'Europe/Oslo' },
      ],
    },
  });
  assert.equal(state.mode, 'indefinite');
  assert.equal(state.until, null);
});
test('expired acknowledged or queued tonight mode is no longer presented as active', () => {
  const state = ghostControlState({
    ...defaults,
    server: { ...tonight, until: now },
    privacy: {
      ...privacy,
      pending: [
        {
          operationId: 'yesterday',
          mode: 'tonight',
          occurredAt: now - 86400000,
          timeZone: 'Europe/Oslo',
        },
      ],
    },
  });
  assert.equal(state.active, false);
  assert.equal(state.canTurnOff, false);
});
