import { OAuth2Client } from 'google-auth-library';
import {
  CalendarFailure,
  calendarProjection,
  nextDate,
  type CalendarProvider,
  type ManagedCalendarEntry,
  type CalendarProjection,
} from './model';

export const GOOGLE_CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';
type Reply = { status: number; data?: unknown; retryAfter?: string | null };
export type GoogleCalendarRequest = (input: {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  url: string;
  data?: unknown;
  headers?: Record<string, string>;
}) => Promise<Reply>;
type GoogleEvent = {
  id?: string;
  etag?: string;
  status?: string;
  summary?: string;
  location?: string;
  description?: string;
  attendees?: unknown[];
  start?: { date?: string; dateTime?: string; timeZone?: string };
  end?: { date?: string; dateTime?: string; timeZone?: string };
  extendedProperties?: { private?: Record<string, string> };
};
function failure(reply: Reply): never {
  const error = (reply.data as { error?: { errors?: { reason?: string }[] } })?.error;
  const reasons = error?.errors?.map((value) => value.reason) ?? [];
  const seconds = Number(reply.retryAfter);
  const delay = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, 3600_000) : 0;
  if (
    reply.status === 401 ||
    (reply.status === 403 &&
      !reasons.some((reason) =>
        ['rateLimitExceeded', 'userRateLimitExceeded'].includes(reason || ''),
      ))
  )
    throw new CalendarFailure('reconnect');
  if (
    [409, 412, 429].includes(reply.status) ||
    reply.status >= 500 ||
    reasons.some((reason) => ['rateLimitExceeded', 'userRateLimitExceeded'].includes(reason || ''))
  )
    throw new CalendarFailure('retry', delay);
  throw new CalendarFailure('conflict');
}
function body(entry: ManagedCalendarEntry) {
  const { when } = entry.projection;
  return {
    summary: entry.projection.title,
    location: entry.projection.location ?? '',
    description: `${when.kind === 'date' ? 'Time to be decided\n' : ''}${entry.projection.url}`,
    start:
      when.kind === 'date'
        ? { date: when.date, timeZone: when.timeZone }
        : { dateTime: new Date(when.start).toISOString(), timeZone: when.timeZone },
    end:
      when.kind === 'date'
        ? { date: nextDate(when.date), timeZone: when.timeZone }
        : { dateTime: new Date(when.end).toISOString(), timeZone: when.timeZone },
    extendedProperties: {
      private: {
        gauteEntry: entry.uid,
        gauteRevision: String(entry.revision),
        gauteUrl: entry.projection.url,
        gauteTimeZone: when.timeZone,
      },
    },
    attendees: [],
    reminders: { useDefault: false },
    status: 'confirmed',
  };
}

export function googleCalendarProvider(
  calendarId: string,
  request: GoogleCalendarRequest,
): CalendarProvider {
  if (!calendarId || calendarId === 'primary' || calendarId.length > 1024)
    throw new CalendarFailure('conflict');
  const base = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`;
  const route = (uid: string) => {
    if (!/^[0-9a-v]{32,128}$/.test(uid)) throw new CalendarFailure('conflict');
    return `${base}/${uid}`;
  };
  return {
    async read(uid) {
      const reply = await request({ method: 'GET', url: route(uid) });
      if (reply.status === 404) return null;
      if (reply.status === 410) return { version: '', owned: true, entry: null, deleted: true };
      if (reply.status !== 200) failure(reply);
      const event = reply.data as GoogleEvent;
      if (event.id !== uid) throw new CalendarFailure('conflict');
      if (event.status === 'cancelled')
        return { version: event.etag ?? '', owned: true, entry: null, deleted: true };
      const own = event.extendedProperties?.private;
      if (own?.gauteEntry !== uid || !event.etag || event.attendees?.length)
        return { version: event.etag ?? '', owned: false, entry: null, deleted: false };
      const revision = Number(own.gauteRevision);
      if (!Number.isSafeInteger(revision) || revision < 1) throw new CalendarFailure('conflict');
      let when: CalendarProjection['when'];
      if (event.start?.date && event.end?.date) {
        if (event.end.date !== nextDate(event.start.date)) throw new CalendarFailure('conflict');
        when = {
          kind: 'date',
          date: event.start.date,
          timeZone: event.start.timeZone || own.gauteTimeZone || 'UTC',
        };
      } else if (event.start?.dateTime && event.end?.dateTime) {
        when = {
          kind: 'time',
          start: Date.parse(event.start.dateTime),
          end: Date.parse(event.end.dateTime),
          timeZone: event.start.timeZone || own.gauteTimeZone || 'UTC',
        };
      } else throw new CalendarFailure('conflict');
      const projection = calendarProjection({
        title: event.summary ?? '',
        ...(event.location ? { location: event.location } : {}),
        url: own.gauteUrl,
        when,
      });
      // Description is managed too: an external edit is reconciled to Gaute.
      const expected = body({ uid, revision, projection });
      return {
        version: event.etag,
        owned: true,
        deleted: false,
        entry: event.description === expected.description ? { uid, revision, projection } : null,
      };
    },
    async write(entry, previous) {
      if (previous && (!previous.owned || previous.deleted || !previous.version))
        throw new CalendarFailure('conflict');
      const reply = await request(
        previous
          ? {
              method: 'PUT',
              url: `${route(entry.uid)}?sendUpdates=none`,
              data: body(entry),
              headers: { 'If-Match': previous.version },
            }
          : {
              method: 'POST',
              url: `${base}?sendUpdates=none`,
              data: { ...body(entry), id: entry.uid },
            },
      );
      if (![200, 201].includes(reply.status)) failure(reply);
    },
    async remove(uid, previous) {
      if (!previous.owned || !previous.version) throw new CalendarFailure('conflict');
      const reply = await request({
        method: 'DELETE',
        url: `${route(uid)}?sendUpdates=none`,
        headers: { 'If-Match': previous.version },
      });
      if (![200, 204, 404, 410].includes(reply.status)) failure(reply);
    },
  };
}

// The client library performs Google's supported server credential flow. Access
// tokens remain in memory; only an encrypted refresh credential is persisted.
export async function authenticatedGoogleCalendar(input: {
  calendarId: string;
  refreshToken: string;
  persistRefreshToken: (token: string) => Promise<void>;
}) {
  const clientId = process.env.GAUTE_GOOGLE_CALENDAR_CLIENT_ID;
  const clientSecret = process.env.GAUTE_GOOGLE_CALENDAR_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new CalendarFailure('unavailable');
  const oauth = new OAuth2Client({
    clientId,
    clientSecret,
    transporterOptions: { timeout: 15_000, retry: false },
  });
  oauth.setCredentials({ refresh_token: input.refreshToken });
  let latestRefresh = input.refreshToken;
  // Listen before refresh: the pinned client emits the raw response before
  // restoring the previous refresh_token in its returned credentials object.
  oauth.on('tokens', (tokens) => {
    if (tokens.refresh_token) latestRefresh = tokens.refresh_token;
  });
  try {
    const { credentials } = await oauth.refreshAccessToken();
    if (latestRefresh !== input.refreshToken) await input.persistRefreshToken(latestRefresh);
    oauth.setCredentials({
      ...credentials,
      refresh_token: latestRefresh,
    });
  } catch (error) {
    const reply = (error as { response?: Reply }).response;
    const code = (reply?.data as { error?: string })?.error;
    if (code === 'invalid_grant') throw new CalendarFailure('reconnect');
    if (['invalid_client', 'unauthorized_client', 'invalid_scope'].includes(code || ''))
      throw new CalendarFailure('unavailable');
    throw new CalendarFailure('retry');
  }
  let persistedRefresh = latestRefresh;
  const request = googleCalendarRequest(oauth);
  return googleCalendarProvider(input.calendarId, async (requestInput) => {
    try {
      return await request(requestInput);
    } finally {
      if (latestRefresh !== persistedRefresh) {
        await input.persistRefreshToken(latestRefresh);
        persistedRefresh = latestRefresh;
        oauth.credentials.refresh_token = latestRefresh;
      }
    }
  });
}

export function googleCalendarRequest(oauth: OAuth2Client): GoogleCalendarRequest {
  return async (request) => {
    try {
      const reply = await oauth.request({ ...request, retry: false, timeout: 15_000 });
      return {
        status: reply.status,
        data: reply.data,
        retryAfter: reply.headers.get('retry-after'),
      };
    } catch (error) {
      const reply = (
        error as {
          response?: {
            status: number;
            data: unknown;
            headers?: { get: (name: string) => string | null };
          };
        }
      ).response;
      if (!reply) throw new CalendarFailure('retry');
      return {
        status: reply.status,
        data: reply.data,
        retryAfter: reply.headers?.get('retry-after'),
      };
    }
  };
}
