import { useShallow } from 'zustand/react/shallow';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useProfile } from '@/lib/profile';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import React, { useState, useEffect } from 'react';
import { View, Platform, ActivityIndicator } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Text } from '@/components/ui/text';
import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import Users from 'lucide-react-native/icons/users';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useStore } from '@/lib/store';
import * as Linking from 'expo-linking';
import { queueJoinTarget } from '@/lib/app-links';
import { openQueueInApp } from '@/lib/link-actions';
import { parseInvite } from '@/lib/shared-protocol';
export default function JoinQueue() {
  const appNavigation = useAppNavigation();
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const { profile } = useProfile();
  const params = useLocalSearchParams<{
      invite?: string;
      session?: string;
      view?: string;
      route?: string;
      '#'?: string;
    }>(),
    s = useStore(
      useShallow((state) => ({
        joinShared: state.joinShared,
        pendingChanges: state.pendingChanges,
        ready: state.ready,
        shareUrl: state.shareUrl,
        shared: state.shared,
      })),
    ),
    [name, setName] = useState(profile.displayName),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const nativeURL = Linking.useLinkingURL();
  const [hash, setHash] = useState(() =>
    Platform.OS !== 'web' || typeof window === 'undefined' ? '' : window.location.hash,
  );
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const update = () => setHash(window.location.hash);
    update();
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  let target: ReturnType<typeof queueJoinTarget> | undefined,
    linkError = '';
  try {
    target = queueJoinTarget(params, hash, Platform.OS === 'web' ? null : nativeURL);
  } catch (e) {
    if (params.invite || params.session || params.view || hash)
      linkError = e instanceof Error ? e.message : t('Invalid invite link.');
  }
  const invite = target?.invite || '',
    route = target?.route || '',
    viewer = target?.viewer || false;
  let restored = false;
  try {
    if (s.ready && s.shared && target) {
      const current = parseInvite(s.shareUrl),
        target = parseInvite(invite);
      restored = current.token === target.token && current.baseUrl === target.baseUrl;
    }
  } catch {}
  useEffect(() => {
    if (!restored || busy) return;
    if (route) appNavigation.open({ pathname: '/route', params: { saved: route } }, 'replace');
    else appNavigation.open('/tonight', 'replace');
  }, [restored, busy, route, appNavigation]);
  if (restored && !busy)
    return (
      <Screen>
        <View className="flex-1 items-center justify-center gap-4">
          <ActivityIndicator color={colors.primary} />
          <Text>{t('Opening your group…')}</Text>
        </View>
      </Screen>
    );
  return (
    <Screen>
      <ScreenHeader title={viewer ? t('View queue') : t('Join friends')} />
      <ScreenScroll
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: 'center',
          maxWidth: 520,
        }}
      >
        <Card className="gap-5 p-6">
          <View className="h-14 w-14 items-center justify-center rounded-full bg-secondary">
            <Users size={26} color={colors.primary} />
          </View>
          <Text className="text-3xl font-bold">{viewer ? t('View only') : t('Join group')}</Text>
          {!!target && (
            <Text className="text-sm leading-6 text-muted-foreground">
              {viewer ? t('View only') : t('Plan together. Your personal plan stays saved.')}
            </Text>
          )}
          {!target && !linkError && (
            <View className="rounded-xl bg-secondary p-4">
              <Text className="text-sm leading-6">{t('Open a friend’s invite to join.')}</Text>
            </View>
          )}
          {!viewer && !!target && (
            <View className="gap-2">
              <Label htmlFor="join-name">{t('Your name')}</Label>
              <Input
                nativeID="join-name"
                accessibilityLabel={t('Your name')}
                placeholder={t('How friends know you')}
                value={name}
                onChangeText={setName}
                maxLength={40}
                autoCorrect={false}
                autoComplete="name"
              />
            </View>
          )}
          {!!(error || linkError) && (
            <Text
              accessibilityRole="alert"
              className="rounded-xl bg-secondary p-4 text-sm leading-6 text-destructive"
            >
              {t(error || linkError)}
            </Text>
          )}
          {!!target && (
            <>
              <Button
                disabled={!s.ready || busy || !!s.pendingChanges || (!viewer && !name.trim())}
                onPress={() => {
                  setBusy(true);
                  setError('');
                  void s
                    .joinShared(invite, viewer ? undefined : name.trim() || undefined)
                    .then(() =>
                      route
                        ? appNavigation.open(
                            {
                              pathname: '/route',
                              params: { saved: route },
                            },
                            'replace',
                          )
                        : appNavigation.open(
                            {
                              pathname: '/tonight',
                            },
                            'replace',
                          ),
                    )
                    .catch((e) =>
                      setError(e instanceof Error ? e.message : 'Could not join this group.'),
                    )
                    .finally(() => setBusy(false));
                }}
              >
                {busy && <ActivityIndicator size="small" color={colors.primaryForeground} />}
                <Text>
                  {busy
                    ? viewer
                      ? t('Opening…')
                      : t('Joining…')
                    : viewer
                      ? t('View queue')
                      : t('Join queue')}
                </Text>
              </Button>
              {Platform.OS === 'web' && (
                <Button
                  variant="outline"
                  accessibilityLabel={t('Open in app')}
                  onPress={() => {
                    setError('');
                    void openQueueInApp(invite).catch(() =>
                      setError('Install Gaute on your phone, then open this link again.'),
                    );
                  }}
                >
                  <Text>{t('Open in app')}</Text>
                </Button>
              )}
            </>
          )}
          {!!s.pendingChanges && (
            <Text className="text-sm leading-6 text-muted-foreground">
              {t('Sync pending changes before joining another group.')}
            </Text>
          )}
          <Button variant="ghost" onPress={() => appNavigation.open('/tonight', 'replace')}>
            <Text>{t('Go to my Tonight')}</Text>
          </Button>
        </Card>
      </ScreenScroll>
    </Screen>
  );
}
