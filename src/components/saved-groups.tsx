import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from '@/lib/language';
import React, { useState } from 'react';
import { View } from 'react-native';
import { useStore } from '@/lib/store';
import { Button } from './ui/button';
import { Text } from './ui/text';

export default function SavedGroups({ onOpened }: { onOpened: () => void }) {
  const { t } = useTranslation();
  const { savedGroups, shared, pendingChanges, joinShared } = useStore(
    useShallow((state) => ({
      savedGroups: state.savedGroups,
      shared: state.shared,
      pendingChanges: state.pendingChanges,
      joinShared: state.joinShared,
    })),
  );
  const [busy, setBusy] = useState(''),
    [error, setError] = useState('');
  async function open(invite: string) {
    setBusy(invite);
    setError('');
    try {
      await joinShared(invite);
      onOpened();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open this group.');
    } finally {
      setBusy('');
    }
  }
  return (
    <View className="gap-2">
      {savedGroups.map((group) => (
        <Button
          key={group.invite}
          variant="outline"
          className="h-auto min-h-14 justify-start rounded-xl py-3"
          accessibilityLabel={t('Open saved group ') + group.label}
          disabled={!!busy || !!pendingChanges}
          onPress={() => (shared && group.current ? onOpened() : void open(group.invite))}
        >
          <View className="min-w-0 flex-1 gap-1">
            <Text className="text-left font-semibold">{group.label}</Text>
            <Text className="text-left text-xs text-muted-foreground">
              {shared && group.current
                ? t('Current group')
                : busy === group.invite
                  ? t('Opening…')
                  : group.memberName}
            </Text>
          </View>
        </Button>
      ))}
      {!!pendingChanges && (
        <Text className="text-xs text-muted-foreground">
          {t('Sync pending edits before switching groups.')}
        </Text>
      )}
      {!!error && (
        <Text accessibilityRole="alert" className="mt-2 text-sm text-destructive">
          {t(error)}
        </Text>
      )}
    </View>
  );
}
