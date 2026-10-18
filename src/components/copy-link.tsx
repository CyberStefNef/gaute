import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import React, { useState } from 'react';
import { Platform, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import Check from 'lucide-react-native/icons/check';
import Copy from 'lucide-react-native/icons/copy';
import { Button } from './ui/button';
import { Text } from './ui/text';

export function CopyLink({ url }: { url: string }) {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const [copied, setCopied] = useState('');
  const [error, setError] = useState('');
  return (
    <View className="gap-2">
      <Button
        variant="outline"
        onPress={() => {
          setError('');
          setCopied('');
          void (async () => {
            try {
              if (Platform.OS === 'web') await navigator.clipboard.writeText(url);
              else await Clipboard.setStringAsync(url);
              setCopied(url);
            } catch {
              setError('Select and copy the link below.');
            }
          })();
        }}
      >
        {copied === url ? (
          <Check size={18} color={colors.primary} />
        ) : (
          <Copy size={18} color={colors.primary} />
        )}
        <Text>{copied === url ? t('Copied') : t('Copy link')}</Text>
      </Button>
      {copied === url && (
        <Text accessibilityLiveRegion="polite" className="text-xs text-muted-foreground">
          {t('Link copied.')}
        </Text>
      )}
      {!!error && (
        <>
          <Text accessibilityRole="alert" className="text-xs text-muted-foreground">
            {t(error)}
          </Text>
          <Text selectable className="text-xs leading-5">
            {url}
          </Text>
        </>
      )}
    </View>
  );
}
