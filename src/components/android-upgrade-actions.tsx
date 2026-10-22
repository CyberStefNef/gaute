import React, { useState } from 'react';
import { View } from 'react-native';
import { openURL } from 'expo-linking';
import { useTranslation } from '@/lib/language';
import { PLAY_TESTING_URL } from '@/lib/native-release';
import { Button } from './ui/button';
import { Text } from './ui/text';

export function AndroidUpgradeActions() {
  const { t } = useTranslation();
  const [error, setError] = useState(false);
  async function open(url: string) {
    setError(false);
    try {
      await openURL(url);
    } catch {
      setError(true);
    }
  }
  return (
    <View className="gap-2">
      <View className="flex-row flex-wrap gap-2">
        <Button size="sm" onPress={() => void open(PLAY_TESTING_URL)}>
          <Text>Google Play</Text>
        </Button>
      </View>
      {error && (
        <Text accessibilityRole="alert" className="text-xs text-destructive">
          {t('Could not open the update link. Try again.')}
        </Text>
      )}
    </View>
  );
}
