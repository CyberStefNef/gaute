import { useRef, useState } from 'react';
import UsersRound from 'lucide-react-native/icons/users-round';
import { useAppTheme } from '@/lib/appearance';
import { useTranslation } from '@/lib/language';
import { useAccountName } from '@/lib/use-account-name';
import { EmptyState } from './screen';
import { Button } from './ui/button';
import { View, type ViewInstance } from 'react-native';
import { Input } from './ui/input';
import { Text } from './ui/text';
import { useTourTarget } from './use-tour-target';

/** Social features need a name; ask for it where it is needed instead of in Account. */
export function NameSetup() {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const { ready, saveName } = useAccountName();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const container = useRef<ViewInstance>(null);
  useTourTarget('name-setup', container);
  const canSave = ready && !busy && !!name.trim();
  async function save() {
    if (!canSave) return;
    setBusy(true);
    setError('');
    try {
      await saveName(name);
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : 'Your name couldn’t be saved. Try again.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <View ref={container} collapsable={false}>
      <EmptyState
        title={t('Choose your name')}
        description={t('Friends see this name on invitations and when you share where you are.')}
        icon={<UsersRound size={24} color={colors.primary} />}
      >
        {/* Field and action share one row, as on Account, so the field gets the width. */}
        <View className="w-full flex-row items-center gap-2">
          <Input
            className="min-w-0 flex-1"
            nativeID="social-name"
            accessibilityLabel={t('Your name')}
            value={name}
            onChangeText={(value) => {
              setName(value);
              setError('');
            }}
            placeholder={t('How friends know you')}
            maxLength={40}
            autoComplete="name"
            autoCapitalize="words"
            autoCorrect={false}
            returnKeyType="done"
            editable={!busy}
            onSubmitEditing={() => void save()}
          />
          <Button disabled={!canSave} onPress={() => void save()}>
            <Text>{t(busy ? 'Saving…' : 'Save name')}</Text>
          </Button>
        </View>
        {error ? (
          <Text accessibilityRole="alert" className="text-sm text-destructive">
            {t(error)}
          </Text>
        ) : null}
      </EmptyState>
    </View>
  );
}
