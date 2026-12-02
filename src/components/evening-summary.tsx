import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Check from 'lucide-react-native/icons/check';
import Share2 from 'lucide-react-native/icons/share-2';
import { useAppTheme } from '@/lib/appearance';
import { useCatalogueData } from '@/lib/catalogue-provider';
import type { Catalogue, Venue } from '@/lib/domain';
import { eveningShareText, googleWalkingUrl } from '@/lib/evening-share';
import { shareCard } from '@/lib/share-card';
import { randomToast, toastLine, toastsFor, type Toast } from '@/lib/toasts';
import { durationText, eveningArea, eveningDistanceKm, eveningDuration } from '@/lib/evening-stats';
import { useTranslation } from '@/lib/language';
import { shareLink } from '@/lib/link-actions';
import { SHARED_BASE_URL } from '@/lib/shared-protocol';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { api } from '../../convex/_generated/api';
import type { FunctionReturnType } from 'convex/server';
import { CopyLink } from './copy-link';
import { PlanOptions } from './plan-options';
import { ShareCardPreview } from './share-card';
import { StatsLine } from './stats-line';
import { StopStrip } from './stop-strip';
import { Button } from './ui/button';
import { Icon } from './ui/icon';
import { MenuListItem } from './ui/menu-list';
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
  // The query does not re-run at the morning boundary, so the clock decides.
  const live = evening.live && evening.liveUntil > now;
  const { hours, minutes } = eveningDuration({ ...evening, live }, now);
  const area = eveningArea(evening.stops);
  const km = eveningDistanceKm(evening.stops, venues);
  const time = durationText(t, hours * 60 + minutes);
  // Under 100 m is not a walk between bars (or venues share coordinates).
  const distance =
    km === null || km < 0.1 ? null : { value: number(km), label: t('km between bars') };
  const bars = { value: number(evening.bars), unit: t('barsLabel', { count: evening.bars }) };
  return (
    <View className="gap-2">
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
      <StatsLine
        parts={[
          bars,
          { value: time },
          ...(distance ? [{ value: distance.value, unit: 'km' }] : []),
          // A finished evening already names its area above.
          ...(live && area ? [{ value: area }] : []),
        ]}
      />
      {evening.own ? <RecordChip nightStartsAt={evening.nightStartsAt} /> : null}
      {evening.own ? <CheeredBy names={evening.cheers} /> : <CheersButton evening={evening} />}
      {evening.own ? <EveningShareControl evening={evening} live={live} /> : null}
      {evening.own && !live ? (
        <ShareEveningOutside
          evening={evening}
          heading={area ? t('%{v0} evening', { v0: area }) : t('Evening out')}
          // The heading names the area, so the image's narrow stat columns skip it.
          stats={[
            {
              value: String(evening.bars),
              label: t('barsLabel', { count: evening.bars }),
            },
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
 * An optional toast to sign off the shared text and image, from the plain
 * "Skål!" to the chants people shout. One button on the card; the choices open
 * in a sheet, named by language rather than by flag, which not every browser
 * draws.
 */
function ToastPicker({
  value,
  change,
}: {
  value: Toast | null;
  change: (toast: Toast | null) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="max-w-full shrink"
        accessibilityLabel={
          value
            ? t('Toast: %{v0}', { v0: `${value.toast}, ${t(value.language)}` })
            : t('Add a toast')
        }
        onPress={() => setOpen(true)}
      >
        <Text numberOfLines={1} className="shrink">
          🥂 {value ? value.toast : t('Add a toast')}
        </Text>
        {value ? <Text className="text-muted-foreground">{t(value.language)}</Text> : null}
      </Button>
      {open ? (
        <ToastSheet
          value={value}
          change={(toast) => {
            change(toast);
            setOpen(false);
          }}
          close={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function ToastSheet({
  value,
  change,
  close,
}: {
  value: Toast | null;
  change: (toast: Toast | null) => void;
  close: () => void;
}) {
  const { t, language } = useTranslation();
  const toasts = toastsFor(language);
  const languages = [...new Set(toasts.map((toast) => toast.language))];
  const mark = (checked: boolean) =>
    checked ? (
      <Icon as={Check} size={18} className="text-primary" />
    ) : (
      <View className="w-[18px]" />
    );
  return (
    <PlanOptions title={t('Add a toast')} close={close}>
      <View className="gap-1 px-2 pb-2">
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onPress={() => change(randomToast(Math.random, value))}
        >
          <Text>🎲 {t('Surprise me')}</Text>
        </Button>
        <View role="radiogroup" accessibilityLabel={t('Add a toast')}>
          <MenuListItem
            role="radio"
            accessibilityState={{ checked: !value }}
            title={t('No toast')}
            icon={mark(!value)}
            chevron={false}
            divider
            onPress={() => change(null)}
          />
          {languages.map((name) => (
            <View key={name}>
              <Text
                accessibilityRole="header"
                className="pt-3 text-xs font-semibold text-muted-foreground"
              >
                {t(name)}
              </Text>
              {toasts
                .filter((toast) => toast.language === name)
                .map((toast) => (
                  <MenuListItem
                    key={toast.id}
                    role="radio"
                    accessibilityState={{ checked: value?.id === toast.id }}
                    accessibilityLabel={`${toast.toast}, ${t(name)}`}
                    title={toast.toast}
                    description={t(toast.meaning)}
                    icon={mark(value?.id === toast.id)}
                    chevron={false}
                    onPress={() => change(toast)}
                  />
                ))}
            </View>
          ))}
        </View>
      </View>
    </PlanOptions>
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
  // The copy fallback keeps the link; its text follows the toast picked afterwards.
  const [fallback, setFallback] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const record = records.data?.find(
    (row) => row.kind === 'night-record' && row.nightStartsAt === evening.nightStartsAt,
  );
  const card = shareCard({
    heading,
    date: new Date(evening.startedAt).toLocaleDateString(locale, {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }),
    lines: evening.stops.map((stop) => stop.venueName),
    connected: true,
    stats,
    record: record ? achievementText(t, record) : undefined,
    toast: toast ? toastLine(toast) : undefined,
    footer: 'gaute.beer',
  });
  const text = eveningShareText(
    summary,
    evening.stops.map((stop) => stop.venueName),
    toast ? toastLine(toast) : undefined,
  );
  async function shareText() {
    const byId = venueIndex(venues);
    const url =
      googleWalkingUrl(evening.stops.map((stop) => byId.get(stop.venueId))) ?? SHARED_BASE_URL;
    try {
      if (!(await shareLink(url, t('My evening on Gaute'), text))) setFallback(url);
    } catch (value) {
      // Closing the share sheet is not an error.
      if ((value as { name?: unknown } | null)?.name === 'AbortError') return;
      setFallback(url);
    }
  }
  return (
    <View className="gap-2">
      <View className="flex-row flex-wrap items-center gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm">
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
        <ToastPicker value={toast} change={setToast} />
      </View>
      {fallback ? (
        <>
          <Text selectable className="text-xs leading-5">
            {text}
          </Text>
          <CopyLink key={fallback} url={fallback} />
        </>
      ) : null}
      {previewing ? (
        <ShareCardPreview
          card={card}
          title={t('My evening on Gaute')}
          note={t('Only your own stops are in the image.')}
          close={() => setPreviewing(false)}
        />
      ) : null}
    </View>
  );
}
