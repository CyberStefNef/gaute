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
  onRetry,
  onReset,
  compact = false,
}: {
  catalogueLoaded: boolean;
  fetching: boolean;
  updating: boolean;
  failed: boolean;
  onRetry: () => void;
  onReset: () => void;
  compact?: boolean;
}) {
  const { colors } = useAppTheme();
  const { t } = useTranslation();
  const loading = updating || (!catalogueLoaded && fetching);
  const unavailable = failed || !catalogueLoaded;
  const title = t(
    loading
      ? 'Loading prices…'
      : unavailable
        ? 'Prices couldn’t load'
        : 'No matching places or beers',
  );
  const action = !loading && (
    <Button
      variant={compact ? 'ghost' : 'outline'}
      size="sm"
      onPress={unavailable ? onRetry : onReset}
    >
      <Text>{t(unavailable ? 'Retry' : 'Reset search & filters')}</Text>
    </Button>
  );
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
            : 'Try another search or fewer filters.',
      )}
      className="bg-card px-5 py-5"
    >
      {loading ? <ActivityIndicator color={colors.primary} /> : action}
    </EmptyState>
  );
}
