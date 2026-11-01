import { queueJoinTarget } from './app-links';
import { SHARED_BASE_URL } from './shared-protocol';

/** Accept Gaute invite URLs, never arbitrary QR URLs or navigation targets. */
export function scannedInviteTarget(data: string) {
  if (data.length > 4096) throw new Error('This QR code is not a Gaute group invite.');
  let url: URL;
  try {
    url = new URL(data);
  } catch {
    throw new Error('This QR code is not a Gaute group invite.');
  }
  const web = url.origin === SHARED_BASE_URL && url.pathname === '/join';
  const native =
    (url.protocol === 'gaute:' ||
      (process.env.EXPO_PUBLIC_PREVIEW === '1' && url.protocol === 'gaute-dev:')) &&
    ((!url.hostname && url.pathname === '/join') ||
      (url.hostname === 'join' && ['', '/'].includes(url.pathname)));
  if ((!web && !native) || url.username || url.password)
    throw new Error('This QR code is not a Gaute group invite.');
  try {
    const target = queueJoinTarget({ invite: data });
    return {
      pathname: '/join' as const,
      params: {
        [target.viewer ? 'view' : 'session']: target.token,
        ...(target.route ? { route: target.route } : {}),
      },
    };
  } catch {
    throw new Error('This QR code is not a Gaute group invite.');
  }
}
