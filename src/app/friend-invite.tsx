import { useState } from 'react';
import { Platform } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useAppNavigation } from '@/lib/use-app-navigation';
import * as Linking from 'expo-linking';
import { socialInviteTarget } from '@/lib/social-links';
import { useSocial } from '@/lib/social-context';
import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { SocialEntry } from '@/components/social-entry';
import { Text } from '@/components/ui/text';
import { Button } from '@/components/ui/button';
import { useTranslation } from '@/lib/language';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';

export default function FriendInvite() {
  const params = useLocalSearchParams<{ claim?: string; '#'?: string }>(),
    nativeURL = Linking.useLinkingURL();
  const { backend } = useSocial(),
    { t } = useTranslation();
  const navigation = useAppNavigation();
  const [doneInvite, setDoneInvite] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  let target: { id: string; token: string } | null = null;
  try {
    target = socialInviteTarget(
      params,
      Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.hash : '',
      nativeURL,
    );
  } catch {
    /* Show only the generic unavailable state. */
  }
  return (
    <Screen>
      <ScreenHeader title={t('Friend invitation')} />
      <ScreenScroll>
        {!target ? (
          <Text>{t('Invite unavailable.')}</Text>
        ) : (
          <SocialEntry>
            {doneInvite === target.id ? (
              <>
                <Text accessibilityLiveRegion="polite">{t('You’re connected.')}</Text>
                <Button onPress={() => navigation.open('/friends', 'navigate')}>
                  <Text>{t('Open Friends')}</Text>
                </Button>
              </>
            ) : (
              <Button
                disabled={busy || !backend}
                onPress={() => {
                  if (!backend || !target) return;
                  const { id, token } = target;
                  setBusy(true);
                  setError('');
                  void backend
                    .mutation(api.social.acceptFriendInvite, {
                      inviteId: id as Id<'friendInvites'>,
                      token,
                      confirm: true,
                    })
                    .then(() => setDoneInvite(id))
                    .catch((value) => setError(value.message))
                    .finally(() => setBusy(false));
                }}
              >
                <Text>{t('Accept friend invitation')}</Text>
              </Button>
            )}
            {error ? (
              <Text accessibilityRole="alert">
                {t('Invite unavailable. It may have expired, been revoked or already been used.')}
              </Text>
            ) : null}
          </SocialEntry>
        )}
      </ScreenScroll>
    </Screen>
  );
}
