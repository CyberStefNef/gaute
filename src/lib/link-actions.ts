import { Linking, Platform, Share } from 'react-native';
import { nativeQueueLink } from './app-links';
import { nativeSocialInviteLink, type SocialInviteKind } from './social-links';

/** Text-bearing shares use one text item; separate URL items can duplicate the link in receivers. */
export async function shareLink(url: string, title?: string, message?: string) {
  const text = message ? `${message}\n\n${url}` : url;
  if (Platform.OS === 'web') {
    if (typeof navigator === 'undefined' || !navigator.share) return false;
    await navigator.share({
      ...(message ? { text } : { url }),
      ...(title ? { title } : {}),
    });
  } else
    await Share.share(
      Platform.OS === 'ios' && !message
        ? { url, ...(title ? { title } : {}) }
        : { message: text, ...(title ? { title } : {}) },
    );
  return true;
}

/** Keep the originating page open instead of creating a blank popup tab. */
export async function openQueueInApp(invite: string) {
  await openAppLink(nativeQueueLink(invite));
}

export async function openSocialInviteInApp(
  kind: SocialInviteKind,
  target: { id: string; token: string },
) {
  await openAppLink(nativeSocialInviteLink(kind, target));
}

async function openAppLink(url: string) {
  if (Platform.OS === 'web' && typeof window !== 'undefined') window.location.assign(url);
  else await Linking.openURL(url);
}
