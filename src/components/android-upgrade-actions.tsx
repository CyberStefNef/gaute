import React, { useState } from 'react';
import { View } from 'react-native';
import { openURL } from 'expo-linking';
import { useTranslation } from '@/lib/language';
import { SHARED_BASE_URL } from '@/lib/shared-protocol';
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
      <Text className="text-xs text-muted-foreground">
        {t('Update through the same place you installed Gaute.')}
      </Text>
      <View className="flex-row flex-wrap gap-2">
        <Button
          size="sm"
          onPress={() => void open('https://play.google.com/store/apps/details?id=dev.stef.gaute')}
        >
          <Text>Google Play</Text>
        </Button>
        <Button size="sm" variant="outline" onPress={() => void open(SHARED_BASE_URL + '/apk')}>
          <Text>{t('Download Android app')}</Text>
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
