import { isViewToken, type SharedSession } from './shared-protocol';

type Identity = { memberId?: string; memberToken?: string; memberName?: string };
/** Only a verified move of the same temporary backend may relocate cached access.
 * Incoming links still go through parseInvite's exact-origin check. */
export function relocatePreviewGroups<T extends Identity>(
  session: SharedSession | null,
  records: Record<string, T> | null,
  config: { preview: boolean; current: string; previous: string | undefined },
) {
  let origins: unknown;
  try {
    origins = JSON.parse(config.previous ?? '[]');
  } catch {
    origins = [];
  }
  const temporary = (value: unknown): value is string =>
    typeof value === 'string' && /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(value);
  const allowed = new Set(
    config.preview && temporary(config.current) && Array.isArray(origins)
      ? origins.filter((origin) => temporary(origin) && origin !== config.current)
      : [],
  );
  const next = { ...records };
  function conflict(current: Identity | undefined, old: Identity, token: string) {
    if (isViewToken(token)) return false;
    return Boolean(
      current &&
      !(current.memberId && current.memberId === old.memberId) &&
      !(current.memberToken && current.memberToken === old.memberToken),
    );
  }
  for (const [key, value] of Object.entries(records ?? {})) {
    const index = key.lastIndexOf('#'),
      origin = key.slice(0, index),
      token = key.slice(index + 1);
    if (!allowed.has(origin)) continue;
    const target = config.current + '#' + token;
    if (conflict(next[target], value, token)) continue;
    next[target] = { ...value, ...next[target] };
    delete next[key];
  }
  let restored = session;
  if (
    session &&
    allowed.has(session.baseUrl) &&
    !conflict(next[config.current + '#' + session.token], session, session.token)
  )
    restored = { ...session, baseUrl: config.current };
  return { session: restored, records: next };
}
