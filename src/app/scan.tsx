import { Screen, ScreenHeader } from '@/components/screen';
import { InviteScanner } from '@/components/invite-scanner';
import { useTranslation } from '@/lib/language';

export default function ScanInvite() {
  const { t } = useTranslation();
  return (
    <Screen>
      <ScreenHeader
        title={t('Scan to join')}
        fallback={{ pathname: '/', params: { view: 'tonight' } }}
      />
      <InviteScanner />
    </Screen>
  );
}
