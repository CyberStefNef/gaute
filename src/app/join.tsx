import { useShallow } from 'zustand/react/shallow';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useAccountName } from '@/lib/use-account-name';
import { useSocial } from '@/lib/social-context';
import { retainJoinHash } from '@/lib/join-account-name';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { View, Platform, ActivityIndicator } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Text } from '@/components/ui/text';
import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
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
  const { displayName: name, ready: nameReady } = useAccountName();
  const social = useSocial();
  const connectionReady =
    !social.enabled ||
    (!!social.backend && social.state?.status === 'active' && !social.busy && !social.transition);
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
    [failure, setFailure] = useState<{ key: string; message: string }>(),
    [busy, setBusy] = useState(false);
  const nativeURL = Linking.useLinkingURL();
  const [hash, setHash] = useState(() =>
    Platform.OS !== 'web' || typeof window === 'undefined' ? '' : window.location.hash,
  );
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const update = () =>
      setHash((previous) =>
        retainJoinHash(previous, window.location.pathname, window.location.hash),
      );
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
  const targetKey = JSON.stringify([invite, route, viewer]);
  const error = failure?.key === targetKey ? failure.message : '';
  const setError = useCallback(
    (message: string) => setFailure({ key: targetKey, message }),
    [targetKey],
  );
  const { ready, pendingChanges, joinShared } = s;
  const attempted = useRef('');
  const activeTarget = useRef(targetKey);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    activeTarget.current = targetKey;
  }, [targetKey]);
  const openInvite = useCallback(() => {
    if (
      !invite ||
      !connectionReady ||
      busy ||
      !ready ||
      pendingChanges ||
      (!viewer && (!nameReady || !name.trim()))
    )
      return;
    attempted.current = targetKey;
    setBusy(true);
    setError('');
    void joinShared(invite, viewer ? undefined : name.trim())
      .then(() => {
        if (!mounted.current || activeTarget.current !== targetKey) return;
        appNavigation.open(
          route ? { pathname: '/route', params: { saved: route } } : '/tonight',
          'replace',
        );
      })
      .catch((e) => {
        if (mounted.current && activeTarget.current === targetKey)
          setError(e instanceof Error ? e.message : 'Could not join this group.');
      })
      .finally(() => {
        if (mounted.current) setBusy(false);
      });
  }, [
    invite,
    connectionReady,
    route,
    viewer,
    targetKey,
    busy,
    ready,
    pendingChanges,
    joinShared,
    nameReady,
    name,
    appNavigation,
    setError,
  ]);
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
  useEffect(() => {
    if (Platform.OS !== 'web' && !restored && attempted.current !== targetKey) openInvite();
  }, [restored, targetKey, openInvite]);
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
      <ScreenHeader title={viewer ? t('Group') : t('Join group')} fallback="/tonight" />
      <ScreenScroll>
        <View className="gap-4">
          {(busy ||
            (!!target &&
              (!s.ready ||
                !nameReady ||
                (social.enabled && (social.busy || social.state === null))))) && (
            <View className="flex-row items-center gap-3 py-4">
              <ActivityIndicator color={colors.primary} />
              <Text>{t(busy ? (viewer ? 'Opening…' : 'Joining…') : 'Loading…')}</Text>
            </View>
          )}
          {!!target &&
            social.enabled &&
            !connectionReady &&
            !social.busy &&
            social.state !== null && (
              <Button
                variant="outline"
                onPress={() => {
                  if (social.state?.status === 'recovery-required' || social.transition)
                    appNavigation.open('/identity-settings');
                  else void social.connect();
                }}
              >
                <Text>
                  {t(
                    social.state?.status === 'recovery-required' || social.transition
                      ? 'Restore access'
                      : 'Retry connection',
                  )}
                </Text>
              </Button>
            )}
          {!target && !linkError && (
            <Button onPress={() => appNavigation.open('/scan', 'replace')}>
              <Text>{t('Scan to join')}</Text>
            </Button>
          )}
          {!viewer && !!target && nameReady && !name && (
            <Button variant="outline" onPress={() => appNavigation.open('/account')}>
              <Text>{t('Add your name in Account')}</Text>
            </Button>
          )}
          {!!(error || linkError) && (
            <Text
              accessibilityRole="alert"
              className="rounded-xl bg-secondary p-4 text-sm leading-6 text-destructive"
            >
              {t(error || linkError)}
            </Text>
          )}
          {!!target && (Platform.OS === 'web' || !!error) && !busy && (
            <>
              <Button
                disabled={
                  !s.ready ||
                  !connectionReady ||
                  busy ||
                  !!s.pendingChanges ||
                  (!viewer && (!nameReady || !name.trim()))
                }
                onPress={openInvite}
              >
                {busy && <ActivityIndicator size="small" color={colors.primaryForeground} />}
                <Text>
                  {error ? t('Try again') : viewer ? t('Open shared plan') : t('Join group')}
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
        </View>
      </ScreenScroll>
    </Screen>
  );
}
