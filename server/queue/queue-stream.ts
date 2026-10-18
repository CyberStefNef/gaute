import type { SQLDatabase } from './database';
import { SharedQueue, bearer, identities, handle, json, noContent, headers } from './queue';

// Watch the queue revision and rotate long-lived streams so clients reconnect cleanly.
export function queueStream(request: Request, db?: SQLDatabase) {
  return handle(async () => {
    if (request.method === 'OPTIONS') return noContent();
    if (request.method !== 'GET') return json({ error: 'GET required' }, 405);
    if (!db) throw Error('Queue database missing');
    const token = bearer(request),
      auth = identities(request),
      queue = new SharedQueue(db);
    const initial = await queue.get(token, auth);
    const id = await queue.resolveId(token);
    const encoder = new TextEncoder();
    let closed = false,
      busy = false,
      queries = 2,
      revision = initial.revision,
      ticks = 0;
    let interval: ReturnType<typeof setInterval> | undefined,
      deadline: ReturnType<typeof setTimeout> | undefined;
    const clear = () => {
      if (interval !== undefined) clearInterval(interval);
      if (deadline !== undefined) clearTimeout(deadline);
    };
    const stream = new ReadableStream<Uint8Array>(
      {
        start(controller) {
          const send = (snapshot: unknown) =>
            controller.enqueue(
              encoder.encode('event: snapshot\ndata: ' + JSON.stringify(snapshot) + '\n\n'),
            );
          const finish = () => {
            if (closed) return;
            closed = true;
            clear();
            try {
              controller.close();
            } catch {}
          };
          controller.enqueue(encoder.encode(': connected\n\n'));
          send(initial);
          const tick = async () => {
            if (closed || busy) return;
            if (queries >= 38) {
              finish();
              return;
            }
            busy = true;
            try {
              queries++;
              const row = await db
                .prepare('SELECT revision FROM shared_queues WHERE id=?')
                .bind(id)
                .first<{ revision: number }>();
              if (closed) return;
              if (!row) throw Error('Queue unavailable');
              if (row.revision !== revision) {
                if (queries + 2 > 40) {
                  finish();
                  return;
                }
                queries += 2;
                const snapshot = await queue.get(token, auth);
                if (closed) return;
                revision = snapshot.revision;
                send(snapshot);
              } else if (++ticks % 5 === 0) controller.enqueue(encoder.encode(': keepalive\n\n'));
            } catch {
              if (!closed) {
                closed = true;
                clear();
                controller.error(Error('Live connection interrupted'));
              }
            } finally {
              busy = false;
            }
          };
          interval = setInterval(() => void tick(), 1000);
          deadline = setTimeout(finish, 20000);
        },
        cancel() {
          closed = true;
          clear();
        },
      },
      { highWaterMark: 1 },
    );
    return new Response(stream, {
      headers: {
        ...headers,
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        'X-Accel-Buffering': 'no',
      },
    });
  });
}
