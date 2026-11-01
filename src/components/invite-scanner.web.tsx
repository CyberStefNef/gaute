import { useAppNavigation } from '@/lib/use-app-navigation';
import { useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from '@/lib/language';
import { scannedInviteTarget } from '@/lib/scan-invite';
import { Text } from './ui/text';
import { Button } from './ui/button';
import { Input } from './ui/input';

export function InviteScanner() {
  const appNavigation = useAppNavigation();
  const { t } = useTranslation();
  const [invite, setInvite] = useState('');
  const [error, setError] = useState('');
  return (
    <View className="w-full max-w-xl self-center gap-4 p-4">
      <Text>{t('Scan with your phone’s camera')}</Text>
      <Input
        accessibilityLabel={t('Friend invite link')}
        placeholder={t('Paste an invite link')}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        value={invite}
        onChangeText={setInvite}
      />
      {!!error && (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(error)}
        </Text>
      )}
      <Button
        disabled={!invite.trim()}
        onPress={() => {
          try {
            appNavigation.open(scannedInviteTarget(invite.trim()), 'replace');
          } catch {
            setError('Invalid invite link.');
          }
        }}
      >
        <Text>{t('Open shared plan')}</Text>
      </Button>
      <Button variant="ghost" onPress={() => appNavigation.open('/tonight', 'replace')}>
        <Text>{t('Go to my Tonight')}</Text>
      </Button>
    </View>
  );
}
