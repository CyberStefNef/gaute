import { useState } from 'react';
import { View } from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '@/lib/store';
import { useAccountName } from '@/lib/use-account-name';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useTranslation } from '@/lib/language';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { FieldStatus } from './ui/field-status';
import { toast } from './ui/sonner';

/** Restore the personal plan before creating, keeping the ended group saved. */
export function CreateGroupButton() {
  const { ready, pendingChanges, leaveShared, createShared } = useStore(
    useShallow((state) => ({
      ready: state.ready,
      pendingChanges: state.pendingChanges,
      leaveShared: state.leaveShared,
      createShared: state.createShared,
    })),
  );
  const { displayName, ready: nameReady } = useAccountName();
  const navigation = useAppNavigation();
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function create() {
    if (!displayName.trim()) {
      navigation.open('/account');
      return;
    }
    setBusy(true);
    setError('');
    let left = false;
    try {
      await leaveShared();
      left = true;
      await createShared(displayName.trim());
      navigation.open('/group');
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Could not update the group. Try again.';
      // Leaving unmounts this control. Creation failures still need a visible message.
      if (left) toast(t(message));
      else setError(message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <View className="gap-2">
      <Button
        disabled={busy || !ready || !nameReady || !!pendingChanges}
        onPress={() => void create()}
      >
        <Text>
          {t(
            busy
              ? 'Creating…'
              : displayName.trim()
                ? 'Create new group'
                : 'Add your name in Account',
          )}
        </Text>
      </Button>
      {!!pendingChanges && (
        <FieldStatus
          description={t('Review pending edits in Group before creating another group.')}
        />
      )}
      {!!error && <FieldStatus error description={t(error)} />}
    </View>
  );
}
