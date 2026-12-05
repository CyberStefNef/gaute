import { copyText } from '@/lib/clipboard';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import React, { useState } from 'react';
import { View } from 'react-native';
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
              await copyText(url);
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
          <Copy size={18} color={colors.foreground} />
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
