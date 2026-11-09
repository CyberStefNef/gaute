import { useState } from 'react';
import { Platform } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import * as Linking from 'expo-linking';
import { socialInviteTarget } from '@/lib/social-links';
import { useSocial } from '@/lib/social-context';
import { useTranslation } from '@/lib/language';
import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { SocialEntry } from '@/components/social-entry';
import { Text } from '@/components/ui/text';
import { Button } from '@/components/ui/button';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { useAppNavigation } from '@/lib/use-app-navigation';

export default function EventInvite() {
  const navigation = useAppNavigation();
  const params = useLocalSearchParams<{ claim?: string; '#'?: string }>(),
    nativeURL = Linking.useLinkingURL();
  const { backend } = useSocial(),
    { t } = useTranslation();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  let target: { id: string; token: string } | null = null;
  try {
    target = socialInviteTarget(
      params,
      Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.hash : '',
      nativeURL,
    );
  } catch {
    /* Generic unavailable state only. */
  }
  return (
    <Screen>
      <ScreenHeader title={t('Private event invitation')} />
      <ScreenScroll>
        {!target ? (
          <Text>{t('Invite unavailable.')}</Text>
        ) : (
          <SocialEntry>
            <Button
              disabled={busy || !backend}
              onPress={() => {
                if (!backend || !target) return;
                setBusy(true);
                setError('');
                void backend
                  .mutation(api.events.claimInvite, {
                    inviteId: target.id as Id<'eventInvites'>,
                    token: target.token,
                    confirm: true,
                  })
                  .then((id) =>
                    navigation.open({ pathname: '/event/[id]', params: { id } }, 'replace'),
                  )
                  .catch(() =>
                    setError(
                      'Invite unavailable. It may have expired, been revoked or already been used.',
                    ),
                  )
                  .finally(() => setBusy(false));
              }}
            >
              <Text>{t('Join this event')}</Text>
            </Button>
            {error ? <Text accessibilityRole="alert">{t(error)}</Text> : null}
          </SocialEntry>
        )}
      </ScreenScroll>
    </Screen>
  );
}
