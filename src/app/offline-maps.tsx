import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { OfflineMapsSettings } from '@/components/offline-maps-settings';
import { useTranslation } from '@/lib/language';

export default function OfflineMaps() {
  const { t } = useTranslation();
  return (
    <Screen>
      <ScreenHeader title={t('Offline maps')} fallback="/settings" />
      <ScreenScroll>
        <OfflineMapsSettings />
      </ScreenScroll>
    </Screen>
  );
}
