import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveStream, type LiveStreamDependencies } from '../src/lib/live-stream';
const token = 't'.repeat(43),
  member = 'm'.repeat(43),
  admin = 'a'.repeat(43);
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
const encoder = new TextEncoder();
function stream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>,
    canceled = false;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
    cancel() {
      canceled = true;
    },
  });
  return {
    response: new Response(body, {
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
    }),
    text: (text: string) => controller.enqueue(encoder.encode(text)),
    bytes: (bytes: Uint8Array) => controller.enqueue(bytes),
    end: () => controller.close(),
    get canceled() {
      return canceled;
    },
  };
}
function harness() {
  let now = 0;
  const streams: ReturnType<typeof stream>[] = [],
    requests: { url: string; init: Parameters<LiveStreamDependencies['fetch']>[1] }[] = [],
    messages: unknown[] = [];
  let errors = 0,
    opens = 0;
  const socket = createLiveStream('wss://example.test/api/live', {
    now: () => now,
    fetch: async (url, init) => {
      requests.push({ url, init });
      const s = stream();
      streams.push(s);
      return s.response;
    },
  });
  socket.onopen = () => {
    opens++;
    socket.send(
      JSON.stringify({ type: 'subscribe', token, memberToken: member, adminToken: admin }),
    );
  };
  socket.onmessage = (event) => messages.push(JSON.parse(String(event.data)));
  socket.onerror = () => {
    errors++;
  };
  return {
    socket,
    streams,
    requests,
    messages,
    setNow: (value: number) => {
      now = value;
    },
    get errors() {
      return errors;
    },
    get opens() {
      return opens;
    },
  };
}

test('stream auth stays in headers and incremental UTF-8/CRLF/multiline SSE frames deliver every snapshot', async () => {
  const h = harness();
  await settle();
  assert.equal(h.opens, 1);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].url, 'https://example.test/api/live-sse');
  assert.deepEqual(h.requests[0].init.headers, {
    Accept: 'text/event-stream',
    Authorization: 'Bearer ' + token,
    'X-Queue-Member': member,
  });
  assert.equal(h.requests[0].init.credentials, 'omit');
  assert.equal(h.requests[0].init.redirect, 'error');
  assert.ok(!JSON.stringify(h.requests).includes(admin));
  assert.ok(!h.requests[0].url.includes(token));
  const bytes = encoder.encode(
    ': ready\r\nevent: snapshot\r\ndata: {"revision":1,\r\ndata: "items":[{"note":"Bjørvika Øl 🍺"}]}\r\n\r\nevent:snapshot\ndata:{"revision":2,"items":[]}\n\n',
  );
  for (const byte of bytes) h.streams[0].bytes(new Uint8Array([byte]));
  await settle();
  assert.deepEqual(h.messages, [
    { type: 'snapshot', snapshot: { revision: 1, items: [{ note: 'Bjørvika Øl 🍺' }] } },
    { type: 'snapshot', snapshot: { revision: 2, items: [] } },
  ]);
  assert.equal(h.errors, 0);
  h.socket.close();
  await settle();
  assert.equal(h.streams[0].canceled, true);
  assert.equal(h.requests[0].init.signal.aborted, true);
});

test('planned EOF rotates only the authenticated stream and does not reopen the controller connection', async () => {
  const h = harness();
  await settle();
  h.streams[0].text('event:snapshot\ndata:{"revision":1,"items":[]}\n\n');
  await settle();
  h.setNow(20000);
  h.streams[0].end();
  await settle();
  assert.equal(h.requests.length, 2);
  assert.equal(h.opens, 1);
  assert.equal(h.errors, 0);
  h.streams[1].text(':keepalive\n\nevent:snapshot\ndata:{"revision":2,"items":[]}\n\n');
  await settle();
  assert.deepEqual(
    h.messages.map((message: any) => message.snapshot.revision),
    [1, 2],
  );
  h.socket.close();
  await settle();
  assert.equal(h.streams[1].canceled, true);
  assert.equal(h.requests[1].init.signal.aborted, true);
  h.setNow(60000);
  await settle();
  assert.equal(h.requests.length, 2, 'close prevents later stream rotations');
});

test('heartbeat pongs are asynchronous and depend on recently received stream bytes, including keepalives', async () => {
  const h = harness();
  await settle();
  h.socket.send('{"type":"ping"}');
  await settle();
  assert.equal(h.messages.length, 0);
  h.streams[0].text(':keepalive\n\n');
  await settle();
  h.socket.send('{"type":"ping"}');
  assert.equal(h.messages.length, 0);
  await settle();
  assert.deepEqual(h.messages, [{ type: 'pong' }]);
  h.setNow(16000);
  h.socket.send('{"type":"ping"}');
  await settle();
  assert.equal(h.messages.length, 1);
  h.streams[0].text(':keepalive\n\n');
  await settle();
  h.socket.send('{"type":"ping"}');
  await settle();
  assert.equal(h.messages.length, 2);
  h.socket.close();
});

test('closing during fetch aborts authentication request and never dispatches late frames', async () => {
  let signal: AbortSignal | undefined,
    resolve!: (response: Response) => void,
    errors = 0,
    frames = 0;
  const socket = createLiveStream('wss://example.test/api/live', {
    fetch: (_url, init) => {
      signal = init.signal;
      return new Promise((r) => {
        resolve = r;
      });
    },
  });
  socket.onopen = () => socket.send(JSON.stringify({ type: 'subscribe', token }));
  socket.onerror = () => {
    errors++;
  };
  socket.onmessage = () => {
    frames++;
  };
  await settle();
  socket.close();
  assert.equal(signal?.aborted, true);
  const late = stream();
  resolve(late.response);
  await settle();
  assert.equal(late.canceled, true);
  assert.equal(errors, 0);
  assert.equal(frames, 0);
});

test('HTTP auth errors, malformed events and immediate EOF surface once for controller backoff', async () => {
  let authErrors = 0,
    calls = 0;
  const auth = createLiveStream('wss://example.test/api/live', {
    fetch: async () => {
      calls++;
      return Response.json({ error: 'Forbidden' }, { status: 403 });
    },
  });
  auth.onopen = () => auth.send(JSON.stringify({ type: 'subscribe', token }));
  auth.onerror = () => {
    authErrors++;
  };
  await settle();
  assert.equal(authErrors, 1);
  assert.equal(calls, 1);
  for (const frame of [
    'event:snapshot\ndata:not-json\n\n',
    'event:snapshot\ndata:{"revision":-1.2,"items":[]}\n\n',
  ]) {
    const h = harness();
    await settle();
    h.streams[0].text(frame);
    await settle();
    assert.equal(h.errors, 1);
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].init.signal.aborted, true);
  }
  const early = harness();
  await settle();
  early.streams[0].end();
  await settle();
  assert.equal(early.errors, 1);
  assert.equal(early.requests.length, 1);
});

test('controller stays synced across repeated stream rotations and heartbeats without queue GET polling', async () => {
  const { SharedQueueSync } = await import('../src/lib/shared-queue');
  type Timer = ReturnType<typeof setTimeout>;
  const timers = new Map<Timer, { at: number; run: () => void }>(),
    streams: ReturnType<typeof stream>[] = [],
    statuses: string[] = [];
  const state = {
    token,
    memberToken: member,
    baseUrl: 'https://gaute.beer',
    installationId: 'test',
    snapshot: { revision: 1, items: [] },
    outbox: [],
  };
  let now = 0,
    id = 0,
    queueReads = 0;
  const sync = new SharedQueueSync(
    () => {
      statuses.push(sync.status);
    },
    {
      readState: async <T>(key: string) =>
        (key === 'sharedSession' ? structuredClone(state) : null) as T | null,
      writeState: async () => {},
      fetch: (async () => {
        queueReads++;
        return Response.json(state.snapshot);
      }) as typeof fetch,
      socket: (url) =>
        createLiveStream(url, {
          now: () => now,
          fetch: async () => {
            const s = stream();
            streams.push(s);
            return s.response;
          },
        }),
      later: (run, delay) => {
        const timer = ++id as unknown as Timer;
        timers.set(timer, { at: now + delay, run });
        return timer;
      },
      cancel: (timer) => {
        timers.delete(timer);
      },
    },
  );
  const advance = async (ms: number) => {
    const end = now + ms;
    while (true) {
      const next = [...timers].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      now = next[1].at;
      timers.delete(next[0]);
      next[1].run();
      await settle();
    }
    now = end;
    await settle();
  };
  const initial = () => streams.at(-1)!.text('event:snapshot\ndata:{"revision":1,"items":[]}\n\n');
  await sync.hydrate();
  sync.setActive(true);
  await settle();
  initial();
  await settle();
  for (let step = 1; step <= 12; step++) {
    await advance(5000);
    if (step % 4 === 0) {
      streams.at(-1)!.end();
      await settle();
      initial();
    } else streams.at(-1)!.text(':keepalive\n\n');
    await settle();
    assert.equal(sync.status, 'synced');
  }
  assert.equal(streams.length, 4);
  assert.equal(queueReads, 1);
  assert.ok(!statuses.includes('syncing'));
  sync.setActive(false);
  await settle();
  assert.equal(timers.size, 0);
  assert.equal(streams.at(-1)!.canceled, true);
});

test('large snapshots exceeding the former 2MiB framing limit arrive intact', async () => {
  const h = harness();
  await settle();
  const snapshot = {
    revision: 1,
    items: [{ note: 'Ø'.repeat(2000) }],
    metadata: { geometry: 'x'.repeat(2300000) },
  };
  h.streams[0].text('event:snapshot\ndata:' + JSON.stringify(snapshot) + '\n\n');
  await settle();
  assert.equal(h.errors, 0);
  assert.deepEqual(h.messages, [{ type: 'snapshot', snapshot }]);
  h.socket.close();
});

test('viewer streams accept the distinct capability and never send editor member/admin headers', async () => {
  const view = 'view.' + 'b'.repeat(64) + '.' + 'v'.repeat(43);
  let requested = false;
  const source = stream(),
    socket = createLiveStream('wss://example.test/api/live', {
      fetch: async (url, init) => {
        requested = true;
        assert.equal(url, 'https://example.test/api/live-sse');
        assert.deepEqual(init.headers, {
          Accept: 'text/event-stream',
          Authorization: 'Bearer ' + view,
        });
        return source.response;
      },
    });
  const frames: unknown[] = [];
  socket.onmessage = (event) => frames.push(JSON.parse(String(event.data)));
  socket.onopen = () =>
    socket.send(
      JSON.stringify({ type: 'subscribe', token: view, memberToken: member, adminToken: admin }),
    );
  await settle();
  assert.equal(requested, true);
  source.text('event:snapshot\ndata:{"access":"view","revision":1,"items":[]}\n\n');
  await settle();
  assert.deepEqual(frames, [
    { type: 'snapshot', snapshot: { access: 'view', revision: 1, items: [] } },
  ]);
  socket.close();
});
