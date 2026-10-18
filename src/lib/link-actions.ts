import { Linking, Platform, Share } from 'react-native';
import { nativeQueueLink } from './app-links';

/** A URL must appear in exactly one share field; browsers combine text and URL. */
export async function shareLink(url: string, title?: string) {
  if (Platform.OS === 'web') {
    if (typeof navigator === 'undefined' || !navigator.share) return false;
    await navigator.share({ url, ...(title ? { title } : {}) });
  } else
    await Share.share(
      Platform.OS === 'ios'
        ? { url, ...(title ? { title } : {}) }
        : { message: url, ...(title ? { title } : {}) },
    );
  return true;
}

/** Keep the originating page open instead of creating a blank popup tab. */
export async function openQueueInApp(invite: string) {
  const url = nativeQueueLink(invite);
  if (Platform.OS === 'web' && typeof window !== 'undefined') window.location.assign(url);
  else await Linking.openURL(url);
}
