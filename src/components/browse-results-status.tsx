import { ActivityIndicator, View } from 'react-native';
import { useAppTheme } from '@/lib/appearance';
import { useTranslation } from '@/lib/language';
import { EmptyState } from './screen';
import { Button } from './ui/button';
import { Text } from './ui/text';

export function BrowseResultsStatus({
  catalogueLoaded,
  fetching,
  updating,
  failed,
  incomplete = false,
  offline = false,
  onRetry,
  onReset,
  compact = false,
}: {
  catalogueLoaded: boolean;
  fetching: boolean;
  updating: boolean;
  failed: boolean;
  /** Some cities have no prices and nothing is loading them, so a match may be missing. */
  incomplete?: boolean;
  /** The device is offline: retrying waits for the network by itself. */
  offline?: boolean;
  onRetry: () => void;
  onReset: () => void;
  compact?: boolean;
}) {
  const { colors } = useAppTheme();
  const { t } = useTranslation();
  const loading = updating || (!catalogueLoaded && fetching);
  const unavailable = failed || !catalogueLoaded;
  // An empty search over only some cities must not claim there is no match.
  const partial = !loading && !unavailable && incomplete;
  const title = t(
    loading
      ? 'Loading prices…'
      : unavailable
        ? 'Prices couldn’t load'
        : partial
          ? 'Some cities’ prices couldn’t load'
          : 'No matching places or beers',
  );
  const variant = compact ? 'ghost' : 'outline';
  const reset = (
    <Button variant={variant} size="sm" onPress={onReset}>
      <Text>{t('Reset search & filters')}</Text>
    </Button>
  );
  const retry = (
    <Button variant={variant} size="sm" onPress={onRetry}>
      <Text>{t('Retry')}</Text>
    </Button>
  );
  const action =
    !loading &&
    (unavailable ? (
      retry
    ) : partial && !offline ? (
      <View className="flex-row flex-wrap gap-2">
        {retry}
        {reset}
      </View>
    ) : (
      reset
    ));
  if (compact)
    return (
      <View
        pointerEvents={loading ? 'none' : 'auto'}
        accessibilityLiveRegion="polite"
        className={
          loading
            ? 'self-start flex-row items-center gap-2 rounded-full border border-border bg-card px-3 py-2 shadow-xs'
            : 'self-start gap-1 rounded-xl border border-border bg-card p-3 shadow-xs'
        }
      >
        {loading && <ActivityIndicator size="small" color={colors.primary} />}
        <Text className="shrink text-xs text-muted-foreground">{title}</Text>
        {action}
      </View>
    );
  return (
    <EmptyState
      title={title}
      description={t(
        loading
          ? 'This may take a moment.'
          : unavailable
            ? 'Check your connection and try again.'
            : partial
              ? offline
                ? 'You’re offline. The other cities load when you reconnect.'
                : 'No match in the prices loaded so far. Try again to load the rest.'
              : 'Try another search or fewer filters.',
      )}
      className="bg-card px-5 py-5"
    >
      {loading ? <ActivityIndicator color={colors.primary} /> : action}
    </EmptyState>
  );
}
