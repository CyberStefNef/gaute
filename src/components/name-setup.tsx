import { useState } from 'react';
import UsersRound from 'lucide-react-native/icons/users-round';
import { useAppTheme } from '@/lib/appearance';
import { useTranslation } from '@/lib/language';
import { useAccountName } from '@/lib/use-account-name';
import { EmptyState } from './screen';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Text } from './ui/text';

/** Social features need a name; ask for it where it is needed instead of in Account. */
export function NameSetup() {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const { ready, saveName } = useAccountName();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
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
    <EmptyState
      title={t('Choose your name')}
      description={t('Friends see this name on invitations and when you share where you are.')}
      icon={<UsersRound size={24} color={colors.primary} />}
    >
      <Input
        className="w-72 max-w-full"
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
      <Button className="mt-3" disabled={!canSave} onPress={() => void save()}>
        <Text>{t(busy ? 'Saving…' : 'Save name')}</Text>
      </Button>
      {error ? (
        <Text accessibilityRole="alert" className="mt-2 text-center text-sm text-destructive">
          {t(error)}
        </Text>
      ) : null}
    </EmptyState>
  );
}
