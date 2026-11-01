import { ActivityIndicator, View } from 'react-native';
import { offlineMaps, useOfflineMaps } from '@/lib/offline-maps';
import { useAppTheme } from '@/lib/appearance';
import { useTranslation } from '@/lib/language';
import { Button } from './ui/button';
import { Text } from './ui/text';
import type { CityId } from '@/lib/cities';

export function MapLoadStatus({
  city,
  rendering = false,
}: { city?: CityId; rendering?: boolean } = {}) {
  const state = useOfflineMaps();
  const { colors } = useAppTheme();
  const { t } = useTranslation();
  const saved =
    !!state.shared && (city ? !!state.cities[city] : Object.keys(state.cities).length > 0);
  const published = city ? !!state.manifest?.cities[city] : !!state.manifest;
  const offlineUnavailable = state.ready && state.online === false && !saved;
  if ((state.manifest || state.shared) && !offlineUnavailable && (saved || published))
    return rendering ? (
      <View
        className="absolute left-3 top-3 flex-row items-center gap-2 rounded-lg bg-card px-3 py-2"
        pointerEvents="none"
      >
        <ActivityIndicator size="small" color={colors.primary} />
        <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">
          {t('Loading map…')}
        </Text>
      </View>
    ) : null;
  const loading =
    !offlineUnavailable &&
    (!state.ready || state.refreshing || (!state.manifest && !state.shared && !state.error));
  return (
    <View className="absolute left-3 right-16 top-3 max-w-sm gap-2 rounded-xl border border-border bg-card p-3">
      {loading && <ActivityIndicator color={colors.primary} />}
      <Text
        accessibilityRole={loading ? undefined : 'alert'}
        accessibilityLiveRegion="polite"
        className="text-sm text-muted-foreground"
      >
        {t(
          offlineUnavailable
            ? 'Download a city to use its map without internet.'
            : loading
              ? 'Loading map…'
              : 'Map downloads are unavailable. Check your connection and try again.',
        )}
      </Text>
      {!loading && (
        <Button variant="outline" size="sm" onPress={() => void offlineMaps.refresh()}>
          <Text>{t('Retry')}</Text>
        </Button>
      )}
    </View>
  );
}
