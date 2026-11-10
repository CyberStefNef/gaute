import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boundSceneViewport, sceneTrafficGate } from '../src/lib/game-scene3d-host';
import {
  parseSceneCommand,
  parseSceneReply,
  SCENE3D_MESSAGE_BYTES,
} from '../src/lib/game-3d/scene3d-protocol';

test('native scene rectangles stay inside the device allocation bounds', () => {
  assert.deepEqual(
    boundSceneViewport(
      { x: -500, y: -600, width: 4096, height: 4096 },
      { width: 390, height: 844 },
    ),
    { x: 0, y: 0, width: 390, height: 844 },
  );
  assert.deepEqual(
    boundSceneViewport({ x: 389, y: 843, width: 100, height: 100 }, { width: 390, height: 844 }),
    { x: 389, y: 843, width: 1, height: 1 },
  );
  assert.deepEqual(
    boundSceneViewport({ x: 0, y: 0, width: 1, height: 1 }, { width: 0, height: 0 }),
    { x: 0, y: 0, width: 1, height: 1 },
  );
});
test('native scene traffic has bounded message and volume bursts', () => {
  let now = 0;
  const accept = sceneTrafficGate(() => now);
  for (let i = 0; i < 120; i++) assert.equal(accept('{}'), true);
  assert.equal(accept('{}'), false);
  now = 1000;
  assert.equal(accept('{}'), true);
  assert.equal(accept('x'.repeat(5 * 1024 * 1024)), false);
});
test('the host scene bridge rejects malformed and oversized UTF-8 payloads', () => {
  const message = {
    scene3d: 1,
    scene: 'test',
    request: 1,
    type: 'open',
    rect: { x: 0, y: 0, width: 390, height: 500 },
  };
  assert.equal(parseSceneCommand(JSON.stringify(message))?.type, 'open');
  assert.equal(
    parseSceneCommand(JSON.stringify({ ...message, rect: { ...message.rect, width: 99999 } })),
    null,
  );
  assert.equal(
    parseSceneCommand(
      JSON.stringify({ ...message, extra: '🍺'.repeat(Math.floor(SCENE3D_MESSAGE_BYTES / 4) + 1) }),
    ),
    null,
  );
  assert.deepEqual(
    parseSceneReply({ scene3d: 1, scene: 'test', type: 'error', reason: 'GPU lost' }),
    { scene3d: 1, scene: 'test', type: 'error', reason: 'GPU lost' },
  );
});
