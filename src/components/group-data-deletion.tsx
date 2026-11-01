import { useShallow } from 'zustand/react/shallow';
import { useState } from 'react';
import { View } from 'react-native';
import { useStore } from '@/lib/store';
import { useProfile } from '@/lib/profile';
import { useTranslation } from '@/lib/language';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { Card } from './ui/card';
import { MenuListItem } from './ui/menu-list';
import { PlanOptions } from './plan-options';

export function GroupDataDeletion({
  invite,
  label,
  onDeleted,
  compact = false,
}: {
  compact?: boolean;
  invite?: string;
  label?: string;
  onDeleted?: () => void;
}) {
  const { t } = useTranslation();
  const { deleteGroupIdentity, deleteAllGroupData, ready } = useStore(
    useShallow((state) => ({
      deleteGroupIdentity: state.deleteGroupIdentity,
      deleteAllGroupData: state.deleteAllGroupData,
      ready: state.ready,
    })),
  );
  const { clearProfile } = useProfile();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  async function remove() {
    setBusy(true);
    setError('');
    try {
      if (invite) await deleteGroupIdentity(invite);
      else await deleteAllGroupData(clearProfile);
      setConfirming(false);
      setDone(true);
      onDeleted?.();
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : 'Deletion could not finish. Please try again.',
      );
    } finally {
      setBusy(false);
    }
  }
  const confirmation = (
    <View className="gap-2">
      <Text className="text-sm leading-6 text-muted-foreground">
        {t(
          invite
            ? 'Permanently delete your membership and contributions to this group. Other members keep their data.'
            : 'Permanently delete your profile, plan and saved group memberships on this device and their linked server data. Other devices are separate. Internet is required.',
        )}
      </Text>
      <Text className="text-xs text-muted-foreground">
        {t('Shared copies and temporary backups may remain.')}
      </Text>
      <Text className="font-semibold">{t('This cannot be undone. Continue?')}</Text>
      <Button variant="destructive" disabled={busy} onPress={() => void remove()}>
        <Text>{t(busy ? 'Deleting…' : 'Permanently delete my data')}</Text>
      </Button>
      <Button variant="outline" disabled={busy} onPress={() => setConfirming(false)}>
        <Text>{t('Cancel')}</Text>
      </Button>
    </View>
  );
  if (compact)
    return (
      <View>
        <MenuListItem
          title={label ?? t(invite ? 'Delete my group data' : 'Delete profile and group data')}
          description={label ? t('Delete my group data') : undefined}
          destructive
          onPress={() => {
            setDone(false);
            setConfirming(true);
          }}
          disabled={!ready || busy}
        />
        {done ? <Text accessibilityLiveRegion="polite">{t('Your data was deleted.')}</Text> : null}
        {confirming ? (
          <PlanOptions
            title={label ?? t('Delete profile and group data')}
            close={() => {
              if (!busy) setConfirming(false);
            }}
          >
            {confirmation}
            {!!error && <Text accessibilityRole="alert">{t(error)}</Text>}
          </PlanOptions>
        ) : null}
      </View>
    );
  return (
    <Card className="mt-4 gap-3 p-4">
      {!!label && <Text className="text-base font-semibold">{label}</Text>}
      {done && <Text accessibilityLiveRegion="polite">{t('Your data was deleted.')}</Text>}
      {confirming ? (
        confirmation
      ) : (
        <MenuListItem
          title={label ?? t(invite ? 'Delete my group data' : 'Delete profile and group data')}
          description={label ? t('Delete my group data') : undefined}
          destructive
          onPress={() => {
            setDone(false);
            setConfirming(true);
          }}
          disabled={!ready || busy}
        />
      )}
      {!!error && (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(error)}
        </Text>
      )}
    </Card>
  );
}
