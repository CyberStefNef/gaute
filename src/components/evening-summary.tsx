import { useRef, useState, type ReactNode } from 'react';
import { View, type ViewInstance } from 'react-native';
import Share2 from 'lucide-react-native/icons/share-2';
import { useAppTheme } from '@/lib/appearance';
import { useCatalogueData } from '@/lib/catalogue-provider';
import type { Catalogue, Venue } from '@/lib/domain';
import { eveningCard, eveningShareText, googleWalkingUrl } from '@/lib/evening-share';
import { eveningArea, eveningDistanceKm, eveningDuration } from '@/lib/evening-stats';
import { useTranslation } from '@/lib/language';
import { shareLink } from '@/lib/link-actions';
import { SHARED_BASE_URL } from '@/lib/shared-protocol';
import { shareEveningImage } from '@/lib/share-evening-image';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { api } from '../../convex/_generated/api';
import type { FunctionReturnType } from 'convex/server';
import { CopyLink } from './copy-link';
import { FittedEveningCard } from './evening-card';
import { PlanOptions } from './plan-options';
import { StopStrip } from './stop-strip';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { achievementText, RecordChip } from './records';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';

export type Evening = FunctionReturnType<typeof api.social.evenings>[number];
const selectVenues = (catalogue: Catalogue) => catalogue.venues;
// Every evening row reads the same catalogue: index it once per catalogue.
const venueIndexes = new WeakMap<readonly Venue[], Map<string, Venue>>();
function venueIndex(venues: readonly Venue[]) {
  let index = venueIndexes.get(venues);
  if (!index) venueIndexes.set(venues, (index = new Map(venues.map((venue) => [venue.id, venue]))));
  return index;
}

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
  const { t, number } = useTranslation();
  const venues = venueIndex(useCatalogueData(selectVenues));
  const { hours, minutes } = eveningDuration(evening, now);
  const area = eveningArea(evening.stops);
  const km = eveningDistanceKm(evening.stops, venues);
  const time = hours
    ? t('%{v0} h %{v1}', { v0: hours, v1: minutes })
    : t('%{v0} min', { v0: minutes });
  const distance = km === null ? null : { value: number(km), label: t('km between bars') };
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
      <View className="flex-row flex-wrap gap-x-3 gap-y-2">
        <Stat value={String(evening.bars)} label={t('barsLabel', { count: evening.bars })} />
        <Stat value={time} label={t('time')} />
        {distance ? <Stat {...distance} /> : null}
        {area ? <Stat value={area} label={t('area')} /> : null}
      </View>
      {evening.own ? <RecordChip nightStartsAt={evening.nightStartsAt} /> : null}
      {evening.own ? <CheeredBy names={evening.cheers} /> : <CheersButton evening={evening} />}
      {evening.own ? <EveningShareControl evening={evening} /> : null}
      {evening.own && !evening.live ? (
        <ShareEveningOutside
          evening={evening}
          heading={area ? t('%{v0} evening', { v0: area }) : t('Evening out')}
          // The heading names the area, so the image's narrow stat columns skip it.
          stats={[
            { value: String(evening.bars), label: t('barsLabel', { count: evening.bars }) },
            { value: time, label: t('time') },
            ...(distance ? [distance] : []),
          ]}
          summary={[
            t('My evening on Gaute'),
            `${evening.bars} ${t('barsLabel', { count: evening.bars })}`,
            time,
            distance && `${distance.value} ${distance.label}`,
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

function CheeredBy({ names }: { names: string[] }) {
  const { t } = useTranslation();
  if (!names.length) return null;
  return (
    <Text className="text-sm text-muted-foreground">
      🍻{' '}
      {names.length === 1
        ? t('Cheered by %{v0}', { v0: names[0] })
        : names.length === 2
          ? t('Cheered by %{v0} and %{v1}', { v0: names[0], v1: names[1] })
          : t('Cheered by %{v0} and %{count} others', {
              v0: names[0],
              count: names.length - 1,
            })}
    </Text>
  );
}

/** A friend's one-tap "Cheers" on an evening they can see. Tap again to undo. */
function CheersButton({ evening }: { evening: Evening }) {
  const { t } = useTranslation();
  const { backend } = useSocial();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function toggle() {
    if (!backend) return;
    setBusy(true);
    setError('');
    try {
      await backend.mutation(
        evening.cheered ? api.social.uncheerEvening : api.social.cheerEvening,
        { ownerId: evening.personId, nightStartsAt: evening.nightStartsAt },
      );
    } catch (value) {
      setError(value instanceof Error ? value.message : 'Action unavailable.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <View className="gap-1">
      <Button
        variant={evening.cheered ? 'secondary' : 'outline'}
        size="sm"
        className="self-start"
        disabled={busy || !backend}
        accessibilityState={{ selected: evening.cheered }}
        accessibilityLabel={
          evening.cheered
            ? t('Undo cheers for %{v0}', { v0: evening.displayName })
            : t('Cheers to %{v0}', { v0: evening.displayName })
        }
        onPress={() => void toggle()}
      >
        <Text>🍻 {evening.cheered ? t('Cheered') : t('Cheers')}</Text>
      </Button>
      {error ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(error)}
        </Text>
      ) : null}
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

/**
 * Sends a finished evening to other apps: as text (summary, numbered stops and
 * a Google Maps walking route) or as an image. Only the person's own stops.
 */
function ShareEveningOutside({
  evening,
  summary,
  stats,
  heading,
}: {
  evening: Evening;
  summary: string;
  stats: { value: string; label: string }[];
  heading: string;
}) {
  const { t, locale } = useTranslation();
  const { colors } = useAppTheme();
  const venues = useCatalogueData(selectVenues);
  const records = useSocialQuery(api.records.mine, {});
  const view = useRef<ViewInstance>(null);
  const [fallback, setFallback] = useState<{ url: string; text: string } | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const record = records.data?.find(
    (row) => row.kind === 'night-record' && row.nightStartsAt === evening.nightStartsAt,
  );
  const card = eveningCard({
    heading,
    date: new Date(evening.startedAt).toLocaleDateString(locale, {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }),
    stops: evening.stops.map((stop) => stop.venueName),
    stats,
    record: record ? achievementText(t, record) : undefined,
    footer: 'gaute.beer',
  });
  async function shareText() {
    const byId = venueIndex(venues);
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
  async function shareImage() {
    setBusy(true);
    setError('');
    try {
      if (!(await shareEveningImage(view, card, t('My evening on Gaute'))))
        setError('This device cannot share images.');
      else setPreviewing(false);
    } catch (value) {
      if (value instanceof Error && value.name === 'AbortError') return;
      setError('The image could not be shared.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <View className="gap-2">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="self-start">
            <Share2 size={15} color={colors.primary} />
            <Text>{t('Share evening')}</Text>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onPress={() => void shareText()}>
            <Text>{t('Share as text')}</Text>
          </DropdownMenuItem>
          <DropdownMenuItem onPress={() => setPreviewing(true)}>
            <Text>{t('Share as image')}</Text>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {fallback ? (
        <>
          <Text selectable className="text-xs leading-5">
            {fallback.text}
          </Text>
          <CopyLink key={fallback.url} url={fallback.url} />
        </>
      ) : null}
      {previewing ? (
        <PlanOptions title={t('Share as image')} close={() => setPreviewing(false)}>
          <View className="items-center gap-3 pb-2">
            <FittedEveningCard ref={view} card={card} />
            <Text className="text-xs text-muted-foreground">
              {t('Only your own stops are in the image.')}
            </Text>
            <Button className="self-stretch" disabled={busy} onPress={() => void shareImage()}>
              <Text>{t('Share image')}</Text>
            </Button>
            {error ? (
              <Text accessibilityRole="alert" className="text-sm text-destructive">
                {t(error)}
              </Text>
            ) : null}
          </View>
        </PlanOptions>
      ) : null}
    </View>
  );
}
