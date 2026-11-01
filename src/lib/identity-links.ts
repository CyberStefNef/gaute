export function identityPairLink(id: string, token: string, origin = 'https://gaute.beer') {
  if (!/^[a-z0-9_]{10,100}$/i.test(id) || !/^[a-f0-9]{64}$/.test(token))
    throw Error('Pairing unavailable.');
  return `${new URL(origin).origin}/identity-transfer#${new URLSearchParams({ id, token })}`;
}
export function identityPairTarget(
  params: { claim?: string; '#'?: string },
  hash = '',
  nativeURL: string | null = null,
) {
  const pieces = params.claim?.split('.');
  const fragment = new URLSearchParams(
    (hash || params['#'] || (nativeURL ? new URL(nativeURL).hash : '')).replace(/^#/, ''),
  );
  if (pieces && pieces.length !== 2) throw Error('Pairing unavailable.');
  const id = pieces?.[0] || fragment.get('id') || '',
    token = pieces?.[1] || fragment.get('token') || '';
  identityPairLink(id, token);
  return { id, token };
}
export function nativeIdentityPath(url: URL) {
  if (url.pathname !== '/identity-transfer' && url.hostname !== 'identity-transfer') return null;
  if (
    !['gaute:', 'gaute-dev:', 'https:'].includes(url.protocol) ||
    (url.protocol === 'https:' && url.origin !== 'https://gaute.beer')
  )
    return null;
  try {
    const pair = identityPairTarget(Object.fromEntries(url.searchParams), url.hash);
    return '/identity-transfer?' + new URLSearchParams({ claim: `${pair.id}.${pair.token}` });
  } catch {
    return '/identity-transfer';
  }
}
