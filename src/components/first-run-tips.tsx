import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from '@/lib/language';
import { readState, writeState } from '@/lib/storage';
import {
  FIRST_RUN_TIPS,
  FIRST_RUN_TIPS_KEY,
  FIRST_RUN_TIPS_VERSION,
  firstRunTipsSeen,
  showsFirstRunTips,
} from '@/lib/first-run-tips';
import { Button } from './ui/button';
import { Text } from './ui/text';

/** A short orientation, offered once on a fresh install and never again once dismissed. */
export function FirstRunTips() {
  const { t } = useTranslation();
  const path = usePathname();
  const insets = useSafeAreaInsets();
  const [seen, setSeen] = useState<boolean | undefined>(undefined);
  const [step, setStep] = useState(0);
  useEffect(() => {
    let active = true;
    readState<number>(FIRST_RUN_TIPS_KEY)
      .then((saved) => active && setSeen(firstRunTipsSeen(saved)))
      // If storage cannot be read, stay quiet rather than repeat the tips on every launch.
      .catch(() => active && setSeen(true));
    return () => {
      active = false;
    };
  }, []);
  if (seen !== false || !showsFirstRunTips(path)) return null;
  const tip = FIRST_RUN_TIPS[step];
  const last = step === FIRST_RUN_TIPS.length - 1;
  const finish = () => {
    setSeen(true);
    void writeState(FIRST_RUN_TIPS_KEY, FIRST_RUN_TIPS_VERSION).catch(() => {});
  };
  return (
    <View
      pointerEvents="box-none"
      className="absolute left-0 right-0 z-40 items-center"
      style={{
        bottom: insets.bottom + 72,
        paddingLeft: insets.left + 12,
        paddingRight: insets.right + 12,
      }}
    >
      <View className="w-full max-w-xl gap-2 rounded-xl border border-primary/30 bg-card p-4 shadow-lg">
        <Text accessibilityRole="header" accessibilityLiveRegion="polite" className="font-semibold">
          {t(tip.title)}
        </Text>
        <Text className="text-sm text-muted-foreground">{t(tip.body)}</Text>
        <View className="flex-row items-center justify-between gap-2">
          <Text className="text-xs text-muted-foreground">
            {t('%{step} of %{total}', { step: step + 1, total: FIRST_RUN_TIPS.length })}
          </Text>
          <View className="flex-row gap-2">
            {!last && (
              <Button variant="ghost" size="sm" onPress={finish}>
                <Text>{t('Skip')}</Text>
              </Button>
            )}
            <Button size="sm" onPress={() => (last ? finish() : setStep(step + 1))}>
              <Text>{t(last ? 'Got it' : 'Next')}</Text>
            </Button>
          </View>
        </View>
      </View>
    </View>
  );
}
