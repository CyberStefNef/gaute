import { ActivityIndicator, View } from 'react-native';
import { offlineMaps, useOfflineMaps } from '@/lib/offline-maps';
import { useAppTheme } from '@/lib/appearance';
import { useTranslation } from '@/lib/language';
import { Button } from './ui/button';
import { Text } from './ui/text';

export function MapLoadStatus() {
  const state = useOfflineMaps();
  const { colors } = useAppTheme();
  const { t } = useTranslation();
  if (state.manifest || state.shared) return null;
  const loading = !state.ready || state.refreshing || !state.error;
  return (
    <View className="absolute left-3 right-16 top-3 max-w-sm gap-2 rounded-xl border border-border bg-card p-3">
      {loading && <ActivityIndicator color={colors.primary} />}
      <Text
        accessibilityRole={loading ? undefined : 'alert'}
        accessibilityLiveRegion="polite"
        className="text-sm text-muted-foreground"
      >
        {t(
          loading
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
