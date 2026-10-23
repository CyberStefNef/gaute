import { useShallow } from 'zustand/react/shallow';
import { useState } from 'react';
import { View } from 'react-native';
import { useStore } from '@/lib/store';
import { useProfile } from '@/lib/profile';
import { useTranslation } from '@/lib/language';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { Card } from './ui/card';

export function GroupDataDeletion({
  invite,
  label,
  onDeleted,
}: {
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
      else {
        await deleteAllGroupData();
        await clearProfile();
      }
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
  return (
    <Card className="mt-4 gap-3 p-4">
      <Text className="text-base font-semibold">
        {t(invite ? 'Delete my group data' : 'Delete profile and group data')}
      </Text>
      {!!label && <Text className="text-sm text-muted-foreground">{label}</Text>}
      <Text className="text-sm leading-6 text-muted-foreground">
        {t(
          invite
            ? 'Permanently remove your membership, check-ins, votes, counters and content you shared in this group. Other members keep their own content. If you manage the group, another member takes over.'
            : 'Permanently remove every group identity saved on this device and its linked server data, then clear your local profile and personal plan. Memberships on other devices are separate. An internet connection is needed for server deletion.',
        )}
      </Text>
      <Text className="text-xs leading-5 text-muted-foreground">
        {t(
          'Copies already received by other people and temporary backups cannot be recalled. Deletion does not wait for backup expiry.',
        )}
      </Text>
      {done && <Text accessibilityLiveRegion="polite">{t('Your data was deleted.')}</Text>}
      {confirming ? (
        <View className="gap-2">
          <Text className="font-semibold">{t('This cannot be undone. Continue?')}</Text>
          <Button variant="destructive" disabled={busy} onPress={() => void remove()}>
            <Text>{t(busy ? 'Deleting…' : 'Permanently delete my data')}</Text>
          </Button>
          <Button variant="outline" disabled={busy} onPress={() => setConfirming(false)}>
            <Text>{t('Cancel')}</Text>
          </Button>
        </View>
      ) : (
        <Button
          variant="outline"
          disabled={!ready || busy}
          onPress={() => {
            setDone(false);
            setConfirming(true);
          }}
        >
          <Text>{t(invite ? 'Delete my group data' : 'Delete profile and group data')}</Text>
        </Button>
      )}
      {!!error && (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(error)}
        </Text>
      )}
    </Card>
  );
}
