import {
  CalendarFailure,
  type CalendarProvider,
  type ManagedCalendarEntry,
} from '../../../server/calendar/model';

// Test transport only. No production configuration selects this adapter.
export function testProvider(): CalendarProvider {
  const origin = process.env.CALENDAR_PROOF_PROVIDER,
    token = process.env.CALENDAR_PROOF_TOKEN;
  if (!origin || !token || !/^http:\/\/\d+\.\d+\.\d+\.\d+:\d+$/.test(origin))
    throw Error('Missing isolated provider.');
  async function request(uid: string, init?: RequestInit) {
    const response = await fetch(`${origin}/entries/${encodeURIComponent(uid)}`, {
      ...init,
      signal: AbortSignal.timeout(5_000),
      headers: { authorization: `Bearer ${token}`, ...init?.headers },
      redirect: 'error',
    });
    if ([401, 403].includes(response.status)) throw new CalendarFailure('reconnect');
    if ([409, 412, 429].includes(response.status) || response.status >= 500)
      throw new CalendarFailure('retry');
    if (!response.ok && response.status !== 404) throw new CalendarFailure('conflict');
    return response;
  }
  return {
    async read(uid) {
      const response = await request(uid);
      if (response.status === 404) return null;
      const payload = (await response.json()) as ManagedCalendarEntry;
      const version = response.headers.get('etag');
      if (!version) throw new CalendarFailure('conflict');
      return { entry: payload, version, owned: payload.uid === uid, deleted: false };
    },
    async write(payload, previous) {
      const response = await request(payload.uid, {
        method: 'PUT',
        body: JSON.stringify(payload),
        headers: {
          'content-type': 'application/json',
          ...(previous ? { 'if-match': previous.version } : { 'if-none-match': '*' }),
        },
      });
      if (!response.ok) throw new CalendarFailure('retry');
    },
    async remove(uid, previous) {
      await request(uid, { method: 'DELETE', headers: { 'if-match': previous.version } });
    },
  };
}
