export type SocialInviteKind = 'friend' | 'event';
export function socialInviteLink(
  kind: SocialInviteKind,
  id: string,
  token: string,
  base = 'https://gaute.beer',
) {
  const origin = new URL(base).origin;
  if (!/^[a-z\d_]{10,100}$/i.test(id) || !/^[a-f\d-]{72}$/i.test(token))
    throw Error('Invite unavailable.');
  return `${origin}/${kind}-invite#${new URLSearchParams({ id, token })}`;
}
export function socialInviteTarget(
  params: { claim?: string; '#'?: string },
  hash = '',
  nativeURL: string | null = null,
) {
  if (params.claim) {
    const [id, token, extra] = params.claim.split('.');
    if (extra || !id || !token) throw Error('Invite unavailable.');
    socialInviteLink('friend', id, token);
    return { id, token };
  }
  const fragment = hash || params['#'] || (nativeURL ? new URL(nativeURL).hash : '');
  const values = new URLSearchParams(fragment.replace(/^#/, ''));
  const id = values.get('id') || '',
    token = values.get('token') || '';
  socialInviteLink('friend', id, token);
  return { id, token };
}
export function nativeSocialInvitePath(url: URL) {
  const route =
    url.pathname === '/friend-invite' || url.hostname === 'friend-invite'
      ? 'friend-invite'
      : url.pathname === '/event-invite' || url.hostname === 'event-invite'
        ? 'event-invite'
        : null;
  if (!route || !['https:', 'gaute:', 'gaute-dev:'].includes(url.protocol)) return null;
  if (url.protocol === 'https:' && url.origin !== 'https://gaute.beer') return null;
  try {
    const { id, token } = socialInviteTarget(Object.fromEntries(url.searchParams), url.hash);
    return `/${route}?${new URLSearchParams({ claim: `${id}.${token}` })}`;
  } catch {
    return `/${route}`;
  }
}
