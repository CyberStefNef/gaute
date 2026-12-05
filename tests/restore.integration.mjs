// Run against the disposable CI backend around the export/import commands:
//   node tests/restore.integration.mjs seed "$RUNNER_TEMP/restore-receipt.json"
//   convex export ... && convex import --replace-all ...
//   node tests/restore.integration.mjs verify "$RUNNER_TEMP/restore-receipt.json"
// Requires matching loopback CONVEX_SELF_HOSTED_URL / CONVEX_INTEGRATION_URL and
// CONVEX_SELF_HOSTED_ADMIN_KEY. Never use this helper through a production tunnel.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';
import { guest } from './integration-social.mjs';
import { jsonToConvex } from 'convex/values';

const root = fileURLToPath(new URL('../', import.meta.url));
const [mode, receiptFile] = process.argv.slice(2);
assert.ok(
  ['seed', 'verify'].includes(mode) && receiptFile && process.argv.length === 4,
  'Usage: node tests/restore.integration.mjs seed|verify <private-receipt-file>',
);
const configuredUrl = process.env.CONVEX_SELF_HOSTED_URL;
const adminKey = process.env.CONVEX_SELF_HOSTED_ADMIN_KEY;
assert.ok(
  configuredUrl && adminKey,
  'An explicitly configured isolated self-hosted backend is required',
);
const deployment = new URL(configuredUrl);
assert.ok(
  deployment.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(deployment.hostname) &&
    deployment.pathname === '/' &&
    !deployment.search &&
    !deployment.hash &&
    !deployment.username &&
    !deployment.password,
  'Restore integration only permits a loopback HTTP deployment',
);
const address = deployment.origin;
assert.ok(
  !process.env.CONVEX_INTEGRATION_URL ||
    new URL(process.env.CONVEX_INTEGRATION_URL).href === deployment.href,
  'CONVEX_INTEGRATION_URL must match the isolated self-hosted deployment',
);
const admin = new ConvexHttpClient(address, {
  logger: false,
  fetch: (url, init) =>
    fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(20000) }),
});
admin.setAdminAuth(adminKey);
const ownerAuth = (host) => ({
  token: host.token,
  memberToken: host.memberToken,
  adminToken: host.adminToken,
});

// Read-only inline query protocol used by the installed Convex CLI. Keeping
// inspection here avoids adding an operator/test endpoint to the application.
async function inspect(body) {
  const response = await fetch(address + '/api/run_test_function', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers: { 'Content-Type': 'application/json', Authorization: 'Convex ' + adminKey },
    body: JSON.stringify({
      adminKey,
      args: {},
      bundle: {
        path: 'testQuery.js',
        source:
          'import { query } from "convex:/_system/repl/wrappers.js";\n' +
          'export default query({ handler: async (ctx) => {\n' +
          body +
          '\n} });',
      },
      format: 'convex_encoded_json',
    }),
  });
  assert.ok(response.ok, 'Isolated restore inspection request failed');
  const result = await response.json();
  assert.equal(result.status, 'success', 'Isolated restore inspection query failed');
  return jsonToConvex(result.value);
}

function importRows(table, rows, replace = false) {
  const temporary = mkdtempSync(path.join(os.tmpdir(), 'gaute-restore-delivery-'));
  try {
    const file = path.join(temporary, 'rows.json');
    writeFileSync(file, JSON.stringify(rows), { mode: 0o600 });
    const environment = {
      ...process.env,
      CONVEX_SELF_HOSTED_URL: address,
      CONVEX_SELF_HOSTED_ADMIN_KEY: adminKey,
      CONVEX_DEPLOYMENT: '',
    };
    delete environment.CONVEX_DEPLOY_KEY;
    const result = spawnSync(
      process.execPath,
      [
        path.join(root, 'node_modules/convex/bin/main.js'),
        'import',
        replace ? '--replace' : '--append',
        '--table',
        table,
        '--yes',
        file,
      ],
      { cwd: root, env: environment, encoding: 'utf8', timeout: 60000 },
    );
    // CLI output is captured so credentials cannot accidentally enter CI logs.
    assert.ok(!result.error && result.status === 0, 'Isolated durable fixture import failed');
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

async function onlyDelivery(marker) {
  const jobs = await inspect('return await ctx.db.query("pushDeliveries").take(2);');
  assert.equal(jobs.length, 1, 'Restore fixture requires exclusive ownership of the push queue');
  assert.equal(jobs[0].event.id, marker, 'An unrelated push job must never be replaced');
  return jobs[0];
}

const restorePushToken = 'ExpoPushToken[restore-schedule-test-only]';
// A kept local backend runs this probe again. Expire only this probe's own
// deliveries and let recovery delete them; any other job still fails the seed.
async function removeRestoreDeliveries() {
  const jobs = await inspect('return await ctx.db.query("pushDeliveries").take(101);');
  if (!jobs.length) return;
  assert.ok(
    jobs.length <= 100 && jobs.every((job) => job.token === restorePushToken),
    'Restore recovery probe requires an isolated push queue without unrelated jobs',
  );
  importRows(
    'pushDeliveries',
    jobs.map(({ scheduledJob: _schedule, ...job }) => ({ ...job, expiresAt: 0 })),
    true,
  );
  await admin.mutation(makeFunctionReference('push:recover'), {});
}

async function seed() {
  await removeRestoreDeliveries();
  assert.equal(
    (await inspect('return await ctx.db.query("pushDeliveries").take(1);')).length,
    0,
    'Restore recovery probe requires an empty isolated push queue',
  );
  const marker = 'restore-' + randomUUID();
  const hostGuest = await guest(),
    friendGuest = await guest();
  const preparation = await hostGuest.call('prepareCreate');
  const host = await hostGuest.call('create', {}, { name: 'Restore host', preparation });
  const joining = await hostGuest.call('prepareJoin', { token: host.token });
  const join = {
    token: host.token,
    input: { name: 'Restore friend', joinToken: joining.joinToken },
  };
  const friend = await friendGuest.call('member', { token: join.token }, join.input);
  const item = {
    id: marker,
    venueId: 'restore-bar',
    venue: 'Restore test bar',
    beer: 'Lager',
    price: 59,
    ml: 500,
    done: false,
    note: 'Persist across export and import',
    condition: 'Regular',
    addedAt: new Date().toISOString(),
    rank: 0,
    city: 'gothenburg',
    currency: 'SEK',
  };
  const add = { id: marker + '-add', type: 'add', itemId: item.id, item };
  const drink = {
    id: marker + '-drink',
    type: 'drink',
    itemId: item.id,
    memberId: host.memberId,
    delta: 1,
  };
  await hostGuest.call('apply', ownerAuth(host), [add, drink]);
  // A real check-in creates the privacy-stamped notification. The friend
  // subscribes afterwards, so no immediate delivery job reaches the provider.
  await hostGuest.call('presence', ownerAuth(host), {
    scope: 'journey',
    action: 'arrive',
    venueId: item.venueId,
  });
  await friendGuest.call(
    'notifications',
    { token: host.token, memberToken: friend.memberToken },
    { action: 'subscribe', pushToken: restorePushToken },
  );
  await hostGuest.call('ratings', ownerAuth(host), {
    action: 'start',
    venueId: item.venueId,
    venueName: item.venue,
  });
  const round = (await hostGuest.snapshot(ownerAuth(host))).metadata.rounds[0];
  const roundId = round.id;
  const vote = {
    action: 'vote',
    roundId,
    score: 4,
    expectedState: JSON.stringify([round.status, round.myScore ?? null, round.myScoreVersion ?? 0]),
    requestId: 'action-' + marker + '-vote',
  };
  const voteResult = await hostGuest.call('ratings', ownerAuth(host), vote);
  // A newer choice makes replay meaningful: the original receipt must return
  // its old result without reverting the member's subsequent vote.
  await hostGuest.call('ratings', ownerAuth(host), { action: 'vote', roundId, score: 5 });
  const baseline = await hostGuest.snapshot(ownerAuth(host));
  assert.equal(baseline.items.length, 1);
  assert.equal(baseline.items[0].beerCounts[host.memberId], 1);
  assert.equal(baseline.metadata.members.length, 2);
  assert.equal(baseline.metadata.rounds[0].myScore, 5);
  assert.ok(voteResult.revision < baseline.revision);
  const key = createHash('sha256').update(host.token).digest('hex');
  const group = await inspect(
    `return await ctx.db.query("groups").withIndex("key", q => q.eq("key", ${JSON.stringify(key)})).unique();`,
  );
  assert.ok(group, 'Created fixture group must be stored');
  const notifications = await inspect(
    `return await ctx.db.query("notifications").withIndex("groupKey", q => q.eq("groupId", ${JSON.stringify(group._id)})).collect();`,
  );
  assert.equal(notifications.length, 1, 'The check-in must create one notification');
  const { createdAt: _created, recipientIds, ...event } = notifications[0].value;
  assert.deepEqual(recipientIds, [friend.memberId]);
  assert.equal(event.memberId, host.memberId);
  const delivery = {
    groupId: group._id,
    groupKey: group.key,
    memberId: friend.memberId,
    // Valid subscription authority must survive restore and recovery. The
    // six-hour due time exceeds this probe's one-hour receipt lifetime, so the
    // transactional claim remains unavailable before any SDK construction.
    token: restorePushToken,
    language: 'en',
    event,
    attempts: 2,
    expiresAt: Date.now() + 86400000,
    ticketId: marker + '-ticket',
    nextAttemptAt: Date.now() + 6 * 3600000,
  };
  importRows('pushDeliveries', [delivery]);
  const stored = await onlyDelivery(event.id);
  const receipt = {
    version: 1,
    address,
    createdAt: Date.now(),
    marker,
    deliveryMarker: event.id,
    sessions: { host: hostGuest.saved(), friend: friendGuest.saved() },
    preparation,
    host: { ...ownerAuth(host), memberId: host.memberId },
    friend: { memberId: friend.memberId, memberToken: friend.memberToken },
    join,
    add,
    drink,
    vote,
    voteResult,
    baseline,
    delivery: { ...delivery, _id: stored._id, _creationTime: stored._creationTime },
  };
  writeFileSync(receiptFile, JSON.stringify(receipt), { mode: 0o600, flag: 'wx' });
  console.log('Restore fixture seeded; private receipt written. Export/import may now run.');
}

async function verify() {
  const receipt = JSON.parse(readFileSync(receiptFile, 'utf8'));
  assert.equal(receipt.version, 1, 'Unsupported restore fixture receipt');
  assert.equal(receipt.address, address, 'Receipt belongs to a different isolated deployment');
  assert.ok(
    receipt.createdAt <= Date.now() && Date.now() - receipt.createdAt < 3600000,
    'Restore receipt must come from this test run within the past hour',
  );
  const auth = ownerAuth(receipt.host);
  // Restored guest sessions keep their identities and group links.
  const hostGuest = await guest(receipt.sessions.host),
    friendGuest = await guest(receipt.sessions.friend);
  const snapshot = hostGuest.snapshot;
  assert.deepEqual(
    await snapshot(auth),
    receipt.baseline,
    'Authenticated snapshot changed on restore',
  );
  const recoveredHost = await hostGuest.call(
    'create',
    {},
    { name: 'Restore host', preparation: receipt.preparation },
  );
  assert.ok(
    recoveredHost.memberId === receipt.host.memberId &&
      recoveredHost.memberToken === receipt.host.memberToken &&
      recoveredHost.token === receipt.host.token,
    'Creation retry lost its original identity after restore',
  );
  const recoveredFriend = await friendGuest.call(
    'member',
    { token: receipt.join.token },
    receipt.join.input,
  );
  assert.ok(
    recoveredFriend.memberId === receipt.friend.memberId &&
      recoveredFriend.memberToken === receipt.friend.memberToken,
    'Join retry lost its original identity after restore',
  );
  const beforeRetry = await snapshot(auth);
  await hostGuest.call('apply', auth, [receipt.add, receipt.drink]);
  assert.deepEqual(
    await snapshot(auth),
    beforeRetry,
    'Restored operation receipts must prevent duplicate counts and revision changes',
  );
  assert.equal(beforeRetry.items[0].beerCounts[receipt.host.memberId], 1);
  assert.equal(beforeRetry.metadata.members.length, 2);
  assert.deepEqual(
    await hostGuest.call('ratings', auth, receipt.vote),
    receipt.voteResult,
    'Restored action receipt must return the original result even after later edits',
  );
  assert.deepEqual(
    await snapshot(auth),
    beforeRetry,
    'Retrying an old vote must preserve the newer choice and revision',
  );
  assert.equal(beforeRetry.metadata.rounds[0].myScore, 5);
  await assert.rejects(
    hostGuest.call('ratings', auth, { ...receipt.vote, score: 1 }),
    (error) => error.data?.status === 409,
    'Restored action receipts must still bind their original payload',
  );
  await assert.rejects(
    snapshot({ token: receipt.host.token, memberToken: 'unrecognized-restore-member' }),
    (error) => error.data?.status === 403,
    'Restored credentials must still reject an unknown identity',
  );

  const restored = await onlyDelivery(receipt.deliveryMarker);
  const { scheduledJob: _schedule, ...durable } = restored;
  assert.deepEqual(durable, receipt.delivery, 'Durable push fields changed on export/import');
  const eligible = await admin.query(makeFunctionReference('push:pending'), { id: restored._id });
  assert.equal(eligible?._id, restored._id, 'Restored subscription must authorize its delivery');
  assert.ok(restored.nextAttemptAt > Date.now(), 'Restore fixture must remain in the future');
  assert.equal(
    await admin.mutation(makeFunctionReference('push:claim'), { id: restored._id }),
    null,
    'The future restore fixture must never obtain a claim for SDK delivery',
  );
  // Same-backend import may retain scheduled functions, and cron may run between
  // seed and export. Explicitly inject a missing reference after proving the
  // durable roundtrip, rather than treating command success as recovery proof.
  importRows('pushDeliveries', [durable], true);
  await admin.mutation(makeFunctionReference('push:recover'), {});
  const recovered = await onlyDelivery(receipt.deliveryMarker);
  assert.ok(recovered.scheduledJob, 'Durable delivery did not recreate its missing schedule');
  const { scheduledJob, ...preserved } = recovered;
  assert.deepEqual(
    preserved,
    durable,
    'Recovery changed receipt delay, attempts or delivery fields',
  );
  const scheduled = await inspect(
    `return await ctx.db.system.get(${JSON.stringify(scheduledJob)});`,
  );
  assert.equal(
    scheduled?.state.kind,
    'pending',
    'Recovered delivery needs an executable pending job',
  );
  assert.equal(
    scheduled.scheduledTime,
    durable.nextAttemptAt,
    'Recovery must retain receipt delay',
  );
  await admin.mutation(makeFunctionReference('push:recover'), {});
  assert.equal(
    (await onlyDelivery(receipt.deliveryMarker)).scheduledJob,
    scheduledJob,
    'Repeated recovery must reuse the pending schedule',
  );
  await removeRestoreDeliveries();
  assert.equal(
    (await inspect('return await ctx.db.query("pushDeliveries").take(1);')).length,
    0,
    'The restore fixture must leave an empty push queue for the next run',
  );
  console.log(
    'Restore verified: authenticated data, creation/join recovery, queue/action receipts and durable schedule recovery.',
  );
}

await (mode === 'seed' ? seed() : verify());
