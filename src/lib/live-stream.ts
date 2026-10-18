import type { LiveSocket } from './shared-queue';
import { isInviteToken, isViewToken } from './shared-protocol';

type Subscription = { token: string; memberToken?: string };
type StreamRequest = {
  method: 'GET';
  headers: Record<string, string>;
  signal: AbortSignal;
  credentials: 'omit';
  redirect: 'error';
};
export type LiveStreamDependencies = {
  fetch: (url: string, init: StreamRequest) => Promise<Response>;
  now: () => number;
};
const defaults: LiveStreamDependencies = {
  // Explicit Expo fetch supplies streaming response bodies on installed Android/iOS builds too.
  fetch: async (url, init) => {
    const { fetch } = await import('expo/fetch');
    return fetch(url, init);
  },
  now: Date.now,
};
const validToken = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const MAX_EVENT = 8 * 1024 * 1024;

/** Incremental SSE framing; both UTF-8 characters and CRLF delimiters may span chunks. */
class SnapshotEvents {
  private buffer = '';
  private event = '';
  private data: string[] = [];
  private size = 0;
  constructor(private snapshot: (value: unknown) => void) {}
  feed(text: string, final = false) {
    this.buffer += text;
    while (true) {
      const boundary = this.buffer.search(/[\r\n]/);
      if (
        boundary < 0 ||
        (!final && this.buffer[boundary] === '\r' && boundary === this.buffer.length - 1)
      )
        break;
      const line = this.buffer.slice(0, boundary),
        length = this.buffer[boundary] === '\r' && this.buffer[boundary + 1] === '\n' ? 2 : 1;
      this.buffer = this.buffer.slice(boundary + length);
      this.line(line);
    }
    if (this.buffer.length + this.size > MAX_EVENT) throw new Error('Live event too large');
    if (final && (this.buffer || this.data.length)) throw new Error('Incomplete live event');
  }
  private line(line: string) {
    if (!line) {
      if (this.event === 'snapshot' && this.data.length)
        this.snapshot(JSON.parse(this.data.join('\n')));
      this.event = '';
      this.data = [];
      this.size = 0;
      return;
    }
    if (line.startsWith(':')) return;
    const colon = line.indexOf(':'),
      field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') this.event = value;
    if (field === 'data') {
      this.size += value.length;
      if (this.size > MAX_EVENT) throw new Error('Live event too large');
      this.data.push(value);
    }
  }
}

class LiveStream implements LiveSocket {
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  private closed = false;
  private subscribed = false;
  private lastByte?: number;
  private controller?: AbortController;
  private reader?: ReadableStreamDefaultReader<Uint8Array>;
  private readonly url: string;
  constructor(
    url: string,
    private deps: LiveStreamDependencies,
  ) {
    const endpoint = new URL(url);
    endpoint.protocol =
      endpoint.protocol === 'wss:'
        ? 'https:'
        : endpoint.protocol === 'ws:'
          ? 'http:'
          : endpoint.protocol;
    if (!['https:', 'http:'].includes(endpoint.protocol)) throw new Error('Invalid live endpoint');
    endpoint.pathname = '/api/live-sse';
    endpoint.search = '';
    endpoint.hash = '';
    this.url = endpoint.toString();
    void Promise.resolve().then(() => {
      if (!this.closed) this.onopen?.();
    });
  }
  send(data: string) {
    if (this.closed) return;
    const message = JSON.parse(data);
    if (message.type === 'ping') {
      if (this.lastByte !== undefined && this.deps.now() - this.lastByte < 15000) {
        // Match socket event ordering: the controller arms its timeout after send() returns.
        void Promise.resolve().then(() => {
          if (!this.closed) this.onmessage?.({ data: JSON.stringify({ type: 'pong' }) });
        });
      }
      return;
    }
    if (
      this.subscribed ||
      message.type !== 'subscribe' ||
      !isInviteToken(message.token) ||
      (message.memberToken !== undefined && !validToken(message.memberToken))
    )
      throw new Error('Invalid live subscription');
    this.subscribed = true;
    const subscription: Subscription = {
      token: message.token,
      ...(!isViewToken(message.token) && message.memberToken
        ? { memberToken: message.memberToken }
        : {}),
    };
    void this.consume(subscription).catch(() => {
      if (!this.closed) {
        const error = this.onerror;
        this.close();
        error?.();
      }
    });
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.controller?.abort();
    void this.reader?.cancel().catch(() => {});
  }
  private async consume(subscription: Subscription) {
    while (!this.closed) {
      const started = this.deps.now(),
        controller = new AbortController();
      this.controller = controller;
      let receivedSnapshot = false;
      const response = await this.deps.fetch(this.url, {
        method: 'GET',
        credentials: 'omit',
        redirect: 'error',
        signal: controller.signal,
        headers: {
          Accept: 'text/event-stream',
          Authorization: 'Bearer ' + subscription.token,
          ...(subscription.memberToken ? { 'X-Queue-Member': subscription.memberToken } : {}),
        },
      });
      if (this.closed) {
        void response.body?.cancel().catch(() => {});
        return;
      }
      if (
        !response.ok ||
        !response.headers.get('Content-Type')?.toLowerCase().startsWith('text/event-stream') ||
        !response.body
      )
        throw new Error('Live stream unavailable');
      const reader = response.body.getReader();
      this.reader = reader;
      const decoder = new TextDecoder();
      const events = new SnapshotEvents((snapshot) => {
        if (
          !snapshot ||
          typeof snapshot !== 'object' ||
          !Number.isSafeInteger((snapshot as { revision?: number }).revision) ||
          !Array.isArray((snapshot as { items?: unknown }).items)
        )
          throw new Error('Invalid live snapshot');
        receivedSnapshot = true;
        if (!this.closed)
          this.onmessage?.({ data: JSON.stringify({ type: 'snapshot', snapshot }) });
      });
      try {
        while (!this.closed) {
          const { value, done } = await reader.read();
          if (this.closed) return;
          if (done) {
            events.feed(decoder.decode(), true);
            break;
          }
          if (value?.byteLength) {
            this.lastByte = this.deps.now();
            events.feed(decoder.decode(value, { stream: true }));
          }
        }
      } finally {
        this.reader = undefined;
        try {
          reader.releaseLock();
        } catch {}
      }
      // Planned server rotations preserve the controller connection, status and optimistic outbox.
      // An immediate/empty EOF is a failure, avoiding a tight HTTP reconnect loop.
      if (!this.closed && (!receivedSnapshot || this.deps.now() - started < 1000))
        throw new Error('Live stream ended early');
    }
  }
}

export function createLiveStream(
  url: string,
  deps: Partial<LiveStreamDependencies> = {},
): LiveSocket {
  return new LiveStream(url, { ...defaults, ...deps });
}
