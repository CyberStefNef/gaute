import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Share2 from 'lucide-react-native/icons/share-2';
import { useAppTheme } from '@/lib/appearance';
import { useCatalogueData } from '@/lib/catalogue-provider';
import type { Catalogue } from '@/lib/domain';
import { eveningShareText, googleWalkingUrl } from '@/lib/evening-share';
import { eveningArea, eveningDuration } from '@/lib/evening-stats';
import { useTranslation } from '@/lib/language';
import { shareLink } from '@/lib/link-actions';
import { SHARED_BASE_URL } from '@/lib/shared-protocol';
import { useSocial } from '@/lib/social-context';
import { api } from '../../convex/_generated/api';
import type { FunctionReturnType } from 'convex/server';
import { CopyLink } from './copy-link';
import { StopStrip } from './stop-strip';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { RecordChip } from './records';

export type Evening = FunctionReturnType<typeof api.social.evenings>[number];
const selectVenues = (catalogue: Catalogue) => catalogue.venues;

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View className="min-h-12 min-w-20 flex-1">
      <Text className="font-semibold" numberOfLines={2}>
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
  // The query does not re-run at the morning boundary, so the clock decides.
  const live = evening.live && evening.liveUntil > now;
  const { hours, minutes } = eveningDuration({ ...evening, live }, now);
  const area = eveningArea(evening.stops);
  const time = hours
    ? t('%{v0} h %{v1}', { v0: hours, v1: minutes })
    : t('%{v0} min', { v0: minutes });
  return (
    <View className="gap-3">
      <Text className="text-sm text-muted-foreground">
        {live ? t('Out now') : area ? t('%{v0} evening', { v0: area }) : t('Evening out')}
      </Text>
      <StopStrip
        stops={evening.stops.map((stop, index) => ({
          key: stop.venueId + index,
          name: stop.venueName,
        }))}
        current={live ? evening.stops.length - 1 : undefined}
      />
      <View className="flex-row flex-wrap gap-x-3 gap-y-2">
        <Stat value={String(evening.bars)} label={t('barsLabel', { count: evening.bars })} />
        <Stat value={time} label={t('time')} />
        {area ? <Stat value={area} label={t('area')} /> : null}
      </View>
      {evening.own ? <RecordChip nightStartsAt={evening.nightStartsAt} /> : null}
      {evening.own ? <EveningShareControl evening={evening} live={live} /> : null}
      {evening.own && !live ? (
        <ShareEveningOutside
          evening={evening}
          summary={[
            t('My evening on Gaute'),
            `${evening.bars} ${t('barsLabel', { count: evening.bars })}`,
            time,
            area,
          ]
            .filter(Boolean)
            .join(' · ')}
        />
      ) : null}
      {footer}
    </View>
  );
}

function EveningShareControl({ evening, live }: { evening: Evening; live: boolean }) {
  const { t } = useTranslation();
  const { backend } = useSocial();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!(evening.shareable && !live) && !evening.shared) return null;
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

/**
 * Sends a finished evening to any app through the share sheet: a summary, the
 * numbered stops and a Google Maps walking route. Only the person's own stops.
 */
function ShareEveningOutside({ evening, summary }: { evening: Evening; summary: string }) {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const venues = useCatalogueData(selectVenues);
  const [fallback, setFallback] = useState<{ url: string; text: string } | null>(null);
  async function share() {
    const byId = new Map(venues.map((venue) => [venue.id, venue]));
    const url =
      googleWalkingUrl(evening.stops.map((stop) => byId.get(stop.venueId))) ?? SHARED_BASE_URL;
    const text = eveningShareText(
      summary,
      evening.stops.map((stop) => stop.venueName),
    );
    try {
      if (!(await shareLink(url, t('My evening on Gaute'), text))) setFallback({ url, text });
    } catch (value) {
      if (value instanceof Error && value.name === 'AbortError') return;
      setFallback({ url, text });
    }
  }
  return (
    <View className="gap-2">
      <Button variant="outline" size="sm" className="self-start" onPress={() => void share()}>
        <Share2 size={15} color={colors.primary} />
        <Text>{t('Share evening')}</Text>
      </Button>
      {fallback ? (
        <>
          <Text selectable className="text-xs leading-5">
            {fallback.text}
          </Text>
          <CopyLink key={fallback.url} url={fallback.url} />
        </>
      ) : null}
    </View>
  );
}
