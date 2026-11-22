import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import Share2 from 'lucide-react-native/icons/share-2';
import type { FunctionReturnType } from 'convex/server';
import { api } from '../../convex/_generated/api';
import { useAppTheme } from '@/lib/appearance';
import { CITIES } from '@/lib/cities';
import { useTranslation } from '@/lib/language';
import { shareLink } from '@/lib/link-actions';
import { SHARED_BASE_URL } from '@/lib/shared-protocol';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useNow } from '@/lib/use-now';
import { reviewYear, yearHighlights } from '@/lib/year-review';
import { shareCard } from '@/lib/share-card';
import { CopyLink } from './copy-link';
import { ShareCardPreview } from './share-card';
import { SettingToggle } from './setting-toggle';
import { toast } from './ui/sonner';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Text } from './ui/text';

export type Achievement = FunctionReturnType<typeof api.records.mine>[number];
type Translate = ReturnType<typeof useTranslation>['t'];

export function achievementText(
  t: Translate,
  achievement: Pick<Achievement, 'kind' | 'value' | 'city'>,
) {
  if (achievement.kind === 'first-city') {
    const city = achievement.city && Object.hasOwn(CITIES, achievement.city);
    return city
      ? t('First evening in %{city}', { city: CITIES[achievement.city!].localName })
      : t('First evening in a new city');
  }
  if (achievement.kind === 'route-completed')
    return t('Completed a popular %{count}-stop route', { count: achievement.value });
  return achievement.kind === 'night-record'
    ? t('New record: %{count} different bars in one evening', { count: achievement.value })
    : t('%{count} different places explored', { count: achievement.value });
}

/**
 * Celebrates an achievement once, right after the check-in that set it. There
 * is no push notification and nothing suggests visiting another bar.
 */
export function RecordToasts() {
  const { t } = useTranslation();
  const navigation = useAppNavigation();
  const records = useSocialQuery(api.records.mine, {});
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!records.data) return;
    if (!seen.current) {
      seen.current = new Set(records.data.map((row) => row.id));
      return;
    }
    for (const row of records.data) {
      if (seen.current.has(row.id)) continue;
      seen.current.add(row.id);
      // Milestones found in older history are listed, not celebrated.
      if (row.occurredAt < Date.now() - 15 * 60_000) continue;
      toast(
        row.kind === 'night-record'
          ? t('New record: %{count} different bars tonight', { count: row.value })
          : achievementText(t, row),
        {
          action: {
            label: t('Share'),
            onClick: () => navigation.open({ pathname: '/social-map', params: { mode: 'mine' } }),
          },
        },
      );
    }
  }, [records.data, navigation, t]);
  return null;
}

/** The gold chip on an own evening that set a record. */
export function RecordChip({ nightStartsAt }: { nightStartsAt: number }) {
  const { t } = useTranslation();
  const records = useSocialQuery(api.records.mine, {});
  const record = records.data?.find(
    (row) => row.kind === 'night-record' && row.nightStartsAt === nightStartsAt,
  );
  if (!record) return null;
  return (
    <Badge variant="accent" className="max-w-full self-start whitespace-normal rounded-xl py-1">
      <Text className="shrink">★ {achievementText(t, record)}</Text>
    </Badge>
  );
}

/** From 1 November: a private look back at the year, shareable as an image. */
function YourYear() {
  const { t, number } = useTranslation();
  const year = reviewYear(useNow());
  const review = useSocialQuery(api.records.year, { year: year ?? 0 }, year !== null);
  const [previewing, setPreviewing] = useState(false);
  const data = review.data;
  if (year === null || !data) return null;
  const lines = yearHighlights(
    data,
    t,
    (id) => (Object.hasOwn(CITIES, id) ? CITIES[id as keyof typeof CITIES].localName : undefined),
    (minutes) =>
      minutes < 60
        ? t('%{v0} min', { v0: minutes })
        : minutes % 60
          ? t('%{v0} h %{v1}', { v0: Math.floor(minutes / 60), v1: minutes % 60 })
          : t('%{v0} h', { v0: minutes / 60 }),
  );
  const stats = [
    { value: number(data.places), label: t('placesLabel', { count: data.places }) },
    { value: number(data.evenings), label: t('eveningsLabel', { count: data.evenings }) },
    { value: number(data.cities.length), label: t('citiesLabel', { count: data.cities.length }) },
  ];
  return (
    <View className="gap-2 border-b border-border pb-3">
      <Text accessibilityRole="header" className="font-semibold">
        {t('Your %{v0} in Gaute', { v0: year })}
      </Text>
      <View className="flex-row flex-wrap gap-x-3 gap-y-2">
        {stats.map((stat) => (
          <View key={stat.label} className="min-w-20 flex-1">
            <Text className="font-semibold">{stat.value}</Text>
            <Text className="text-xs text-muted-foreground">{stat.label}</Text>
          </View>
        ))}
      </View>
      {lines.map((line) => (
        <Text key={line} className="text-sm">
          {line}
        </Text>
      ))}
      <Text className="text-xs text-muted-foreground">{t('Only you can see this.')}</Text>
      <Button
        variant="outline"
        size="sm"
        className="self-start"
        onPress={() => setPreviewing(true)}
      >
        <Text>{t('Share as image')}</Text>
      </Button>
      {previewing ? (
        <ShareCardPreview
          card={shareCard({
            heading: t('My %{v0} on Gaute', { v0: year }),
            date: String(year),
            lines,
            connected: false,
            stats,
            footer: 'gaute.beer',
          })}
          title={t('My %{v0} on Gaute', { v0: year })}
          note={t('The image shows only these totals and highlights.')}
          close={() => setPreviewing(false)}
        />
      ) : null}
    </View>
  );
}

export function Records() {
  const { t, locale } = useTranslation();
  const records = useSocialQuery(api.records.mine, {});
  if (!records.data?.length) return <YourYear />;
  return (
    <View className="gap-1">
      <YourYear />
      <Text accessibilityRole="header" className="font-semibold">
        {t('Records')}
      </Text>
      <Text className="text-sm text-muted-foreground">
        {t('Only you can see these unless you share one.')}
      </Text>
      {records.data.map((record) => (
        <View key={record.id} className="gap-2 border-b border-border py-3">
          <Badge variant="accent" className="self-start">
            <Text>
              {record.kind === 'night-record'
                ? t('Record')
                : record.kind === 'first-city'
                  ? t('New city')
                  : record.kind === 'route-completed'
                    ? t('Popular route')
                    : t('Milestone')}
            </Text>
          </Badge>
          <Text className="font-semibold">{achievementText(t, record)}</Text>
          <Text className="text-sm text-muted-foreground">
            {new Date(record.occurredAt).toLocaleDateString(locale)}
          </Text>
          <RecordShare record={record} />
        </View>
      ))}
    </View>
  );
}

function RecordShare({ record }: { record: Achievement }) {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const { backend } = useSocial();
  const [showVenues, setShowVenues] = useState(record.showVenues);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [link, setLink] = useState('');
  async function share() {
    if (!backend) return;
    setBusy(true);
    setError('');
    try {
      const { token } = await backend.mutation(api.records.share, {
        achievementId: record.id,
        showVenues,
      });
      const url = `${SHARED_BASE_URL}/r/${token}`;
      setLink(url);
      try {
        if (!(await shareLink(url, achievementText(t, record)))) return;
      } catch (value) {
        if (value instanceof Error && value.name === 'AbortError') return;
      }
    } catch (value) {
      setError(value instanceof Error ? value.message : 'Sharing could not be updated.');
    } finally {
      setBusy(false);
    }
  }
  async function revoke() {
    if (!backend) return;
    setBusy(true);
    setError('');
    try {
      await backend.mutation(api.records.revoke, { achievementId: record.id });
      setLink('');
    } catch (value) {
      setError(value instanceof Error ? value.message : 'Sharing could not be updated.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <View className="gap-2">
      {record.kind === 'night-record' || record.kind === 'route-completed' ? (
        <SettingToggle
          label={t('Show bar names after the evening ends')}
          checked={showVenues}
          disabled={busy}
          onPress={() => setShowVenues((value) => !value)}
        />
      ) : null}
      <Text className="text-xs text-muted-foreground">
        {t('Anyone with the link can see this.')}
      </Text>
      <View className="flex-row flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={busy || !backend}
          onPress={() => void share()}
        >
          <Share2 size={15} color={colors.primary} />
          <Text>{t(record.shared ? 'Share new link' : 'Share link')}</Text>
        </Button>
        {record.shared ? (
          <Button variant="ghost" size="sm" disabled={busy} onPress={() => void revoke()}>
            <Text>{t('Stop sharing')}</Text>
          </Button>
        ) : null}
      </View>
      {link ? <CopyLink key={link} url={link} /> : null}
      {error ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(error)}
        </Text>
      ) : null}
    </View>
  );
}
