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

export function UpdateBanner() {
  return !__DEV__ && Updates.isEnabled ? <NativeUpdateBanner /> : null;
}

function NativeUpdateBanner() {
  const { t } = useTranslation();
  const { prepareForRestart } = useStore();
  const insets = useSafeAreaInsets();
  const { isUpdatePending, isChecking, isDownloading } = Updates.useUpdates();
  const [restarting, setRestarting] = useState(false);
  const [error, setError] = useState(false);
  const busy = useRef(false);
  // Expo handles the launch download. Recheck when returning after five minutes.
  const lastCheck = useRef(0);

  useEffect(() => {
    if (!lastCheck.current) lastCheck.current = Date.now();
    const subscription = AppState.addEventListener('change', (state) => {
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
          await checkAppUpdate();
        } catch {
          // Offline or failed downloads can retry on a later foreground event.
        } finally {
          busy.current = false;
        }
      })();
    });
    return () => subscription.remove();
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

  if (!isUpdatePending) return null;
  return (
    <View
      pointerEvents="box-none"
      className="absolute left-0 right-0 z-50 items-center px-3"
      style={{ bottom: insets.bottom + 64 }}
    >
      <View className="w-full max-w-xl gap-2 rounded-xl border border-primary/30 bg-card p-3 shadow-lg">
        <Text accessibilityLiveRegion="polite" className="text-sm font-semibold">
          {t('Update ready.')}
        </Text>
        <View className="flex-row items-center gap-3">
          <Text className="min-w-0 flex-1 text-xs text-muted-foreground">
            {t('Restart to use the latest version.')}
          </Text>
          <Button size="sm" disabled={restarting} onPress={() => void restart()}>
            <Text>{t(restarting ? 'Restarting…' : 'Restart')}</Text>
          </Button>
        </View>
        {error && (
          <Text accessibilityRole="alert" className="text-xs text-destructive">
            {t('Could not restart. Try again.')}
          </Text>
        )}
      </View>
    </View>
  );
}
