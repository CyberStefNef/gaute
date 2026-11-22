import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { eveningArea, eveningDuration } from '@/lib/evening-stats';
import { useTranslation } from '@/lib/language';
import { useSocial } from '@/lib/social-context';
import { api } from '../../convex/_generated/api';
import type { FunctionReturnType } from 'convex/server';
import { StopStrip } from './stop-strip';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { RecordChip } from './records';

export type Evening = FunctionReturnType<typeof api.social.evenings>[number];

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View className="min-h-12 flex-1">
      <Text className="font-semibold" numberOfLines={1}>
        {value}
      </Text>
      <Text className="text-xs text-muted-foreground" numberOfLines={2}>
        {label}
      </Text>
    </View>
  );
}

export function EveningSummary({
  evening,
  now,
  footer,
}: {
  evening: Evening;
  now: number;
  footer?: ReactNode;
}) {
  const { t } = useTranslation();
  const { hours, minutes } = eveningDuration(evening, now);
  const area = eveningArea(evening.stops);
  return (
    <View className="gap-3">
      <Text className="text-sm text-muted-foreground">
        {evening.live ? t('Out now') : area ? t('%{v0} evening', { v0: area }) : t('Evening out')}
      </Text>
      <StopStrip
        stops={evening.stops.map((stop, index) => ({
          key: stop.venueId + index,
          name: stop.venueName,
        }))}
        current={evening.live ? evening.stops.length - 1 : undefined}
      />
      <View className="flex-row gap-3">
        <Stat value={String(evening.bars)} label={t('barsLabel', { count: evening.bars })} />
        <Stat
          value={
            hours ? t('%{v0} h %{v1}', { v0: hours, v1: minutes }) : t('%{v0} min', { v0: minutes })
          }
          label={t('time')}
        />
        {area ? <Stat value={area} label={t('area')} /> : null}
      </View>
      {evening.own ? <RecordChip nightStartsAt={evening.nightStartsAt} /> : null}
      {evening.own ? <EveningShareControl evening={evening} /> : null}
      {footer}
    </View>
  );
}

function EveningShareControl({ evening }: { evening: Evening }) {
  const { t } = useTranslation();
  const { backend } = useSocial();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!evening.shareable && !evening.shared) return null;
  async function change(share: boolean) {
    if (!backend) return;
    setBusy(true);
    setError('');
    try {
      await backend.mutation(
        share ? api.social.shareEveningWithFriends : api.social.unshareEveningWithFriends,
        { nightStartsAt: evening.nightStartsAt },
      );
    } catch (value) {
      setError(value instanceof Error ? value.message : 'Sharing could not be updated.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <View className="gap-1">
      {evening.shared ? (
        <View className="flex-row items-center gap-2">
          <Text className="min-w-0 flex-1 text-sm text-muted-foreground">
            {t('Friends can see your stops from this evening.')}
          </Text>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy || !backend}
            onPress={() => change(false)}
          >
            <Text>{t('Stop sharing')}</Text>
          </Button>
        </View>
      ) : (
        <>
          <Text className="text-sm text-muted-foreground">
            {t('Only your group saw this evening. Sharing shows friends your own stops.')}
          </Text>
          <Button
            variant="secondary"
            size="sm"
            className="self-start"
            disabled={busy || !backend}
            onPress={() => change(true)}
          >
            <Text>{t('Share with friends')}</Text>
          </Button>
        </>
      )}
      {error ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(error)}
        </Text>
      ) : null}
    </View>
  );
}
