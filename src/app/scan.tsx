import { Screen, ScreenHeader } from '@/components/screen';
import { InviteScanner } from '@/components/invite-scanner';
import { useTranslation } from '@/lib/language';

export default function ScanInvite() {
  const { t } = useTranslation();
  return (
    <Screen>
      <ScreenHeader title={t('Join')} fallback={'/tonight'} />
      <InviteScanner />
    </Screen>
  );
}
