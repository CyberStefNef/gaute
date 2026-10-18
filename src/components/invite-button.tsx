import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import React, { useState } from 'react';
import UserPlus from 'lucide-react-native/icons/user-plus';
import { useStore } from '@/lib/store';
import { useLocalUsage } from '@/lib/local-usage';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { InviteDialog } from './invite-dialog';

export function InviteButton() {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const s = useStore();
  const usage = useLocalUsage();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [invite, setInvite] = useState<{ url: string; view: boolean }>();

  async function prepare(view: boolean) {
    setBusy(true);
    setError('');
    try {
      usage.record('share_started');
      const editUrl = s.shared ? s.shareUrl : await s.createShared();
      const url = view && !s.readonly ? await s.createViewLink() : editUrl;
      setInvite({ url, view });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create an invite. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        className="shrink-0 gap-2 rounded-full border border-primary/20 px-4"
        accessibilityLabel={t('Invite')}
        accessibilityState={{ expanded: open }}
        disabled={!s.ready || busy}
        onPress={() => {
          setInvite(undefined);
          setError('');
          setOpen(true);
          void prepare(s.readonly);
        }}
      >
        <UserPlus size={18} color={colors.secondaryForeground} />
        <Text numberOfLines={1} className="font-semibold">
          {t('Invite')}
        </Text>
      </Button>
      {open && (
        <InviteDialog
          invite={invite}
          readonly={s.readonly}
          busy={busy}
          error={t(error)}
          onChoose={(view) => void prepare(view)}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
