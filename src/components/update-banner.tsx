import { useShallow } from 'zustand/react/shallow';
import React, { useEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import * as Updates from 'expo-updates';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from '@/lib/language';
import { useStore } from '@/lib/store';
import { checkAppUpdate } from '@/lib/app-updates';
import { restartAfterSaving } from '@/lib/update-controller';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { AndroidUpgradeActions } from './android-upgrade-actions';

export function UpdateBanner() {
  return !__DEV__ && Updates.isEnabled ? <NativeUpdateBanner /> : null;
}

function NativeUpdateBanner() {
  const { t } = useTranslation();
  const { prepareForRestart } = useStore(
    useShallow((state) => ({ prepareForRestart: state.prepareForRestart })),
  );
  const insets = useSafeAreaInsets();
  const { isUpdatePending, isChecking, isDownloading } = Updates.useUpdates();
  const [restarting, setRestarting] = useState(false);
  const [error, setError] = useState(false);
  const [nativeUpgrade, setNativeUpgrade] = useState(false);
  const busy = useRef(false);
  const mounted = useRef(false);
  // Expo only finds compatible OTA bundles. Also check for a newer native app.
  const lastCheck = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const check = (state: string | null | undefined) => {
      if (
        state !== 'active' ||
        isUpdatePending ||
        isChecking ||
        isDownloading ||
        busy.current ||
        Date.now() - lastCheck.current < 5 * 60_000
      )
        return;
      busy.current = true;
      lastCheck.current = Date.now();
      void (async () => {
        try {
          const result = await checkAppUpdate();
          if (mounted.current) setNativeUpgrade(result === 'native');
        } catch {
          // Offline or failed downloads can retry on a later foreground event.
        } finally {
          busy.current = false;
        }
      })();
    };
    check(AppState.currentState);
    const subscription = AppState.addEventListener('change', check);
    return () => {
      subscription.remove();
    };
  }, [isUpdatePending, isChecking, isDownloading]);

  async function restart() {
    setRestarting(true);
    setError(false);
    try {
      await restartAfterSaving(prepareForRestart, Updates.reloadAsync);
    } catch {
      setRestarting(false);
      setError(true);
    }
  }

  if (!isUpdatePending && !nativeUpgrade) return null;
  return (
    <View
      pointerEvents="box-none"
      className="absolute left-0 right-0 z-50 items-center"
      style={{
        bottom: insets.bottom + 64,
        paddingLeft: insets.left + 12,
        paddingRight: insets.right + 12,
      }}
    >
      <View className="w-full max-w-xl gap-2 rounded-xl border border-primary/30 bg-card p-3 shadow-lg">
        <Text accessibilityLiveRegion="polite" className="text-sm font-semibold">
          {t(nativeUpgrade ? 'Android app update available.' : 'Update ready.')}
        </Text>
        {nativeUpgrade ? (
          <AndroidUpgradeActions />
        ) : (
          <View className="flex-row items-center gap-3">
            <Text className="min-w-0 flex-1 text-xs text-muted-foreground">
              {t('Restart to use the latest version.')}
            </Text>
            <Button size="sm" disabled={restarting} onPress={() => void restart()}>
              <Text>{t(restarting ? 'Restarting…' : 'Restart')}</Text>
            </Button>
          </View>
        )}
        {error && (
          <Text accessibilityRole="alert" className="text-xs text-destructive">
            {t('Could not restart. Try again.')}
          </Text>
        )}
      </View>
    </View>
  );
}
