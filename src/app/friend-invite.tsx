import { useState } from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import Users from 'lucide-react-native/icons/users';
import Check from 'lucide-react-native/icons/check';
import ArrowRight from 'lucide-react-native/icons/arrow-right';
import Smartphone from 'lucide-react-native/icons/smartphone';
import Link2Off from 'lucide-react-native/icons/link-2-off';
import { useAppNavigation } from '@/lib/use-app-navigation';
import * as Linking from 'expo-linking';
import { socialInviteTarget } from '@/lib/social-links';
import { openSocialInviteInApp } from '@/lib/link-actions';
import { useSocial } from '@/lib/social-context';
import { useAppTheme } from '@/lib/appearance';
import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { SocialEntry } from '@/components/social-entry';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { Button } from '@/components/ui/button';
import { useTranslation } from '@/lib/language';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';

export default function FriendInvite() {
  const params = useLocalSearchParams<{ claim?: string; '#'?: string }>(),
    nativeURL = Linking.useLinkingURL();
  const { backend } = useSocial(),
    { t } = useTranslation(),
    { colors } = useAppTheme();
  const navigation = useAppNavigation();
  const [doneInvite, setDoneInvite] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [handoffError, setHandoffError] = useState('');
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
  const connected = !!target && doneInvite === target.id;
  return (
    <Screen>
      <ScreenHeader title={t('Friend invitation')} />
      <ScreenScroll>
        <View className="gap-6 rounded-3xl border border-border bg-card p-6">
          <View className="items-center gap-5 py-4">
            <View className="h-24 w-24 items-center justify-center rounded-full bg-primary/10">
              <Icon
                as={!target ? Link2Off : connected ? Check : Users}
                size={44}
                className="text-primary"
              />
            </View>
            <View className="items-center gap-3">
              <Text className="text-center text-xs font-semibold uppercase tracking-widest text-primary">
                {t('Friend invitation')}
              </Text>
              <Text accessibilityRole="header" className="text-center text-3xl font-bold">
                {t(
                  !target
                    ? 'Invite unavailable.'
                    : connected
                      ? 'You’re connected.'
                      : 'Good evenings start with friends.',
                )}
              </Text>
              <Text className="text-center text-base leading-6 text-muted-foreground">
                {t(
                  !target
                    ? 'Ask your friend for a fresh invitation link.'
                    : connected
                      ? 'Your next evening together starts here.'
                      : 'Connect on Gaute to make plans and share your evenings.',
                )}
              </Text>
            </View>
          </View>
          {!target ? (
            <Button variant="outline" onPress={() => navigation.open('/community', 'navigate')}>
              <Text>{t('Open Friends')}</Text>
            </Button>
          ) : connected ? (
            <View className="gap-4">
              <Text accessibilityLiveRegion="polite" className="text-center text-primary">
                {t('Friend invitation accepted')}
              </Text>
              <Button size="lg" onPress={() => navigation.open('/community', 'navigate')}>
                <Text>{t('Open Friends')}</Text>
                <Icon as={ArrowRight} size={18} />
              </Button>
            </View>
          ) : (
            <View className="gap-5">
              {Platform.OS === 'web' && (
                <View className="gap-3 rounded-2xl bg-secondary p-4">
                  <Button
                    size="lg"
                    onPress={() => {
                      setHandoffError('');
                      void openSocialInviteInApp('friend', target).catch(() =>
                        setHandoffError('Install Gaute on your phone, then open this link again.'),
                      );
                    }}
                  >
                    <Icon as={Smartphone} size={20} />
                    <Text>{t('Open in app')}</Text>
                  </Button>
                  <Text className="text-center text-sm leading-5 text-muted-foreground">
                    {t(
                      'Already have Gaute? Open this invitation in the app to connect with your existing profile.',
                    )}
                  </Text>
                  {handoffError ? <Text accessibilityRole="alert">{t(handoffError)}</Text> : null}
                </View>
              )}
              {Platform.OS === 'web' && (
                <Text className="text-center text-xs font-medium uppercase tracking-widest text-muted-foreground">
                  {t('Or continue on the web')}
                </Text>
              )}
              <SocialEntry>
                <Button
                  size="lg"
                  variant={Platform.OS === 'web' ? 'outline' : 'default'}
                  disabled={busy || !backend}
                  accessibilityState={{ busy }}
                  onPress={() => {
                    if (!backend || !target || busy) return;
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
                      .catch(() => setError(id))
                      .finally(() => setBusy(false));
                  }}
                >
                  {busy ? (
                    <ActivityIndicator
                      color={Platform.OS === 'web' ? colors.primary : colors.primaryForeground}
                    />
                  ) : (
                    <Icon as={Users} size={20} />
                  )}
                  <Text>{t(busy ? 'Connecting…' : 'Accept friend invitation')}</Text>
                </Button>
                {error === target.id ? (
                  <Text
                    accessibilityRole="alert"
                    className="rounded-xl bg-secondary p-4 text-sm leading-6 text-destructive"
                  >
                    {t('Invite unavailable. It may have expired or been revoked.')}
                  </Text>
                ) : null}
              </SocialEntry>
            </View>
          )}
        </View>
      </ScreenScroll>
    </Screen>
  );
}
