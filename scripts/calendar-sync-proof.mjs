import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { ConvexHttpClient } from 'convex/browser';

// A controlled local HTTP calendar, NOT Apple/Google authorization or API proof.
export async function calendarSyncProvider(gateway, signal) {
  const token = randomBytes(32).toString('hex');
  const entries = new Map(),
    controls = new Map(),
    calls = [];
  let version = 0;
  const server = createServer(async (request, response) => {
    try {
      if (request.headers.authorization !== `Bearer ${token}`) {
        response.writeHead(401).end();
        return;
      }
      const uid = decodeURIComponent(
        new URL(request.url, 'http://local').pathname.slice('/entries/'.length),
      );
      const control = controls.get(uid) ?? {};
      calls.push({ uid, method: request.method });
      if (control.status) {
        response.writeHead(control.status).end();
        return;
      }
      if (control.failures > 0) {
        control.failures--;
        response.writeHead(503).end();
        return;
      }
      if (request.method === 'GET' && control.readGate) {
        control.readStarted = true;
        await control.readGate.promise;
        if (control.readStatus) {
          const status = control.readStatus;
          delete control.readStatus;
          response.writeHead(status).end();
          return;
        }
      }
      let incoming;
      if (request.method === 'PUT') {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        incoming = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      }
      if (request.method === 'PUT' && control.writeGate) {
        control.writeStarted = true;
        await control.writeGate.promise;
      }
      const previous = entries.get(uid);
      if (request.method === 'GET') {
        if (!previous) response.writeHead(404).end();
        else
          response
            .writeHead(200, { 'content-type': 'application/json', etag: previous.version })
            .end(JSON.stringify(previous.payload));
      } else if (request.method === 'PUT') {
        if (
          (previous && request.headers['if-match'] !== previous.version) ||
          (!previous && request.headers['if-none-match'] !== '*')
        ) {
          response.writeHead(412).end();
          return;
        }
        entries.set(uid, { payload: incoming, version: `"${++version}"` });
        if (control.commitGate) {
          control.committed = true;
          await control.commitGate.promise;
        }
        if (control.dropAfterWrite) {
          control.dropAfterWrite = false;
          response.destroy();
        } else response.writeHead(previous ? 204 : 201).end();
      } else if (request.method === 'DELETE') {
        if (!previous) response.writeHead(404).end();
        else if (request.headers['if-match'] !== previous.version) response.writeHead(412).end();
        else {
          entries.delete(uid);
          response.writeHead(204).end();
        }
      } else response.writeHead(405).end();
    } catch {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, gateway, resolve);
  });
  const gates = [];
  function gate() {
    const result = Promise.withResolvers();
    gates.push(result);
    return result;
  }
  async function until(check, label) {
    const deadline = Date.now() + 20_000;
    while (true) {
      signal.throwIfAborted();
      const result = await check();
      if (result) return result;
      assert.ok(Date.now() < deadline, `Timed out: ${label}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  return {
    origin: `http://${gateway}:${server.address().port}`,
    token,
    async close() {
      for (const pending of gates) pending.resolve();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
    async prove({ admin, reference, restartBackend, origin }) {
      const mutate = (name, args) =>
        admin.mutation(
          reference(`${name === 'recover' ? 'calendarSync' : 'calendarFaults'}:${name}`),
          args,
        );
      const inspect = (id) => admin.query(reference('calendarFaults:inspect'), { id });
      const synced = async (id) => {
        try {
          return await until(async () => {
            const row = await inspect(id);
            return row.state === 'synced' && row.appliedRevision === row.revision ? row : null;
          }, 'latest calendar revision');
        } catch (error) {
          const row = await inspect(id);
          throw new Error(
            `Calendar proof did not converge: ${JSON.stringify({ state: row.state, revision: row.revision, appliedRevision: row.appliedRevision, error: row.lastError, attempts: row.attempts, scheduled: row.scheduledState, leased: !!row.lease, requests: calls.filter((call) => call.uid === row.uid).map((call) => call.method) })}`,
            { cause: error },
          );
        }
      };
      async function seed(title, control = {}, delay = 500) {
        const id = await mutate('seed', { title, delay });
        const entry = await inspect(id);
        controls.set(entry.uid, control);
        return entry;
      }
      const count = (uid, method) =>
        calls.filter((call) => call.uid === uid && call.method === method).length;
      await assert.rejects(
        new ConvexHttpClient(origin, { logger: false }).mutation(reference('calendarFaults:seed'), {
          title: 'forged',
        }),
      );

      const basic = await seed('Original commitment');
      await synced(basic._id);
      assert.equal(entries.get(basic.uid).payload.projection.title, 'Original commitment');
      await mutate('change', { id: basic._id, title: 'Rescheduled commitment' });
      await synced(basic._id);
      assert.equal(entries.get(basic.uid).payload.projection.title, 'Rescheduled commitment');
      assert.equal(entries.size, 1);
      await mutate('fault', { id: basic._id, reconcile: true });
      await synced(basic._id);
      assert.equal(
        count(basic.uid, 'PUT'),
        2,
        'Reconciliation must not duplicate an applied write.',
      );
      await mutate('change', { id: basic._id, cancelled: true });
      await synced(basic._id);
      assert.equal(entries.has(basic.uid), false);
      console.log(
        'PASS: server jobs create/update/cancel one stable managed entry, with duplicate reconciliation.',
      );

      const uncertain = await seed('Lost provider response', { dropAfterWrite: true });
      await synced(uncertain._id);
      assert.equal(
        count(uncertain.uid, 'PUT'),
        1,
        'Lost response must reconcile the existing result.',
      );
      const transient = await seed('Transient service error', { failures: 2 });
      await synced(transient._id);
      assert.equal(count(transient.uid, 'GET'), 3);
      const exhausted = await seed('Service remains unavailable', { failures: 20 });
      await until(async () => {
        const row = await inspect(exhausted._id);
        if (row.state === 'blocked') return true;
        if (!row.lease && row.lastError === 'retry')
          await mutate('fault', { id: exhausted._id, dueNow: true });
        return false;
      }, 'bounded retry exhaustion');
      assert.equal(count(exhausted.uid, 'GET'), 8);
      assert.equal(entries.has(exhausted.uid), false);
      console.log(
        'PASS: uncertain writes reconcile; transient failures retry; persistent failures stop with explicit status.',
      );

      const readGate = gate(),
        readControl = { readGate };
      const stale = await seed('Must never be written', readControl);
      await until(() => readControl.readStarted, 'provider read started');
      await mutate('change', { id: stale._id, title: 'Current permitted revision' });
      readGate.resolve();
      await synced(stale._id);
      assert.equal(count(stale.uid, 'PUT'), 1);
      assert.equal(entries.get(stale.uid).payload.projection.title, 'Current permitted revision');

      const writeGate = gate(),
        writeControl = { writeGate };
      const withdrawal = await seed('Withdraw while HTTP write is in flight', writeControl);
      await until(() => writeControl.writeStarted, 'provider write started');
      await mutate('change', { id: withdrawal._id, visible: false });
      writeGate.resolve();
      await synced(withdrawal._id);
      assert.equal(entries.has(withdrawal.uid), false);
      assert.equal(count(withdrawal.uid, 'DELETE'), 1);
      console.log(
        'PASS: revision changes during reads reject stale writes; withdrawal during a write triggers compensating deletion.',
      );

      const disconnected = await seed('Queued before disconnect', {}, 1500);
      await mutate('connection', { id: disconnected._id, connected: false });
      // Let a later independently scheduled row prove the worker had time to run.
      const barrier = await seed('Disconnect barrier', {}, 1800);
      await synced(barrier._id);
      assert.equal(count(disconnected.uid, 'GET'), 0);
      assert.equal(entries.has(disconnected.uid), false);
      await mutate('connection', { id: disconnected._id, connected: true });
      await synced(disconnected._id);
      const revokeControl = { status: 401 };
      const revoked = await seed('Provider consent revoked', revokeControl);
      await until(
        async () => (await inspect(revoked._id)).connection.state === 'needsReconnect',
        'revocation status',
      );
      assert.equal(count(revoked.uid, 'GET'), 1);
      revokeControl.status = undefined;
      await mutate('change', { id: revoked._id, title: 'Latest after revoked consent' });
      await mutate('connection', { id: revoked._id, connected: true });
      await synced(revoked._id);
      assert.equal(
        entries.get(revoked.uid).payload.projection.title,
        'Latest after revoked consent',
      );
      console.log(
        'PASS: disconnect stops queued writes; revoked authorization requires explicit reconnection.',
      );

      const reconnectGate = gate();
      const reconnectControl = { readGate: reconnectGate, readStatus: 401 };
      const reconnected = await seed('Old authorization response', reconnectControl);
      await until(() => reconnectControl.readStarted, 'old authorization request started');
      await mutate('connection', { id: reconnected._id, connected: true });
      reconnectGate.resolve();
      await synced(reconnected._id);
      assert.equal((await inspect(reconnected._id)).connection.state, 'connected');
      assert.equal(count(reconnected.uid, 'GET'), 2);

      const conditionalGate = gate(),
        conditionalControl = { writeGate: conditionalGate };
      const conditional = await seed('Authoritative Gaute commitment', conditionalControl);
      await until(() => conditionalControl.writeStarted, 'conditional write started');
      entries.set(conditional.uid, {
        payload: {
          uid: conditional.uid,
          revision: 0,
          projection: { ...conditional.desired, title: 'Concurrent external edit' },
        },
        version: '"changed-concurrently"',
      });
      conditionalGate.resolve();
      await synced(conditional._id);
      assert.equal(count(conditional.uid, 'PUT'), 2);
      assert.equal(
        entries.get(conditional.uid).payload.projection.title,
        'Authoritative Gaute commitment',
      );
      console.log(
        'PASS: old authorization errors cannot revoke a new connection; provider version conflicts reconcile safely.',
      );

      const conflict = await seed('Must not overwrite another entry');
      const foreign = {
        payload: { uid: 'unrelated-calendar-entry', revision: 1, title: 'Unrelated appointment' },
        version: '"foreign"',
      };
      entries.set(conflict.uid, foreign);
      await until(
        async () => (await inspect(conflict._id)).state === 'blocked',
        'ownership conflict',
      );
      assert.deepEqual(entries.get(conflict.uid), foreign);
      assert.equal(count(conflict.uid, 'PUT'), 0);
      assert.equal(count(conflict.uid, 'DELETE'), 0);

      const commitGate = gate(),
        crashControl = { commitGate };
      const crashed = await seed('Committed before worker termination', crashControl);
      await until(() => crashControl.committed, 'unacknowledged committed write');
      await restartBackend();
      commitGate.resolve();
      await mutate('fault', { id: crashed._id, expireLease: true });
      await until(async () => {
        await mutate('recover', {});
        return (await inspect(crashed._id)).state === 'synced';
      }, 'failed action recovery');
      assert.equal(count(crashed.uid, 'PUT'), 1);
      console.log(
        'PASS: unrelated provider entries are untouched; a worker crash after commit recovers without duplicate writes.',
      );

      const lateGate = gate(),
        lateControl = { writeGate: lateGate };
      const late = await seed('Provider commits after worker termination', lateControl);
      await until(() => lateControl.writeStarted, 'late provider write started');
      await mutate('change', { id: late._id, visible: false });
      await restartBackend();
      await mutate('fault', { id: late._id, expireLease: true });
      await synced(late._id);
      assert.equal(entries.has(late.uid), false);
      lateGate.resolve();
      await until(() => entries.has(late.uid), 'provider commits after withdrawal acknowledgement');
      await mutate('fault', { id: late._id, reconcileDue: true });
      await until(
        async () => !entries.has(late.uid) && (await inspect(late._id)).state === 'synced',
        'tombstone reconciliation removes late provider write',
      );
      console.log(
        'PASS: retained withdrawal state removes a late provider commit after worker termination and an earlier cleanup acknowledgement.',
      );

      const restart = await seed('Scheduled before backend restart', {}, 6000);
      await restartBackend();
      await synced(restart._id);
      assert.equal(
        entries.get(restart.uid).payload.projection.title,
        'Scheduled before backend restart',
      );
      console.log(
        'PASS: durable scheduled calendar work survives a backend restart, without any app/browser session.',
      );
      console.log(
        'NOT PROVEN: real provider adapters/OAuth, iPhone delivery, full event authorization or Ghost/block policy.',
      );
    },
  };
}
