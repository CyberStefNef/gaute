import { useRef, useState } from 'react';
import { View } from 'react-native';
import { api } from '../../convex/_generated/api';
import type { Venue } from '@/lib/domain';
import { useTranslation } from '@/lib/language';
import { getPriceCheckInPosition } from '@/lib/location';
import { checkNearVenue } from '@/lib/price-proposals';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { Button } from './ui/button';
import { Card } from './ui/card';
import { Text } from './ui/text';

type Kind = 'closed' | 'prices';
const SIGN_IN = 'Continue with Google or Apple in Backup & sync to report a bar.';

/**
 * Shown when several people recently reported this bar from the spot. The
 * catalogue stays the authority until a reviewer confirms; this only warns.
 */
export function VenueReportNotice({ venueId }: { venueId: string }) {
  const { t } = useTranslation();
  const summary = useSocialQuery(api.venueReports.summary, { venueId });
  const data = summary.data;
  if (!data?.closed && !data?.prices) return null;
  return (
    <Card className="mt-4 gap-2 p-4" accessibilityRole="alert">
      {data.closed ? (
        <Text className="text-sm font-medium">
          {t('Several people report this bar may be closed. Check before you go.')}
        </Text>
      ) : null}
      {data.prices ? (
        <Text className="text-sm font-medium">
          {t('Several people report prices here may have changed.')}
        </Text>
      ) : null}
    </Card>
  );
}

/**
 * "Something wrong here?": a signed-in person at the bar reports that it is
 * closed or that prices don't match. Location is asked for only on this tap,
 * checked on the server and never stored. Guests are pointed to Backup & sync
 * without a location request, and venues the server cannot place yet show no
 * action at all.
 */
export function VenueReportAction({ venue }: { venue: Venue }) {
  const { t } = useTranslation();
  const { backend } = useSocial();
  const navigation = useAppNavigation();
  const summary = useSocialQuery(api.venueReports.summary, { venueId: venue.id });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<Kind | null>(null);
  const [error, setError] = useState('');
  const locked = useRef(false);
  const data = summary.data;
  async function act(kind: Kind, undo: boolean) {
    if (!backend || locked.current) return;
    locked.current = true;
    setBusy(kind);
    setError('');
    try {
      if (undo) await backend.mutation(api.venueReports.withdraw, { venueId: venue.id, kind });
      else {
        const position = await getPriceCheckInPosition();
        checkNearVenue(venue, position, undefined, 'Move closer to the bar to report it.');
        await backend.mutation(api.venueReports.report, { venueId: venue.id, kind, position });
      }
    } catch (value) {
      setError(value instanceof Error ? value.message : 'Could not connect');
    } finally {
      locked.current = false;
      setBusy(null);
    }
  }
  if (!backend || !data || data.reporting === 'unavailable') return null;
  const signIn = data.reporting === 'sign-in' || error === SIGN_IN;
  const choices: { kind: Kind; label: string; done: string }[] = [
    { kind: 'closed', label: 'The bar is closed', done: 'You reported that the bar is closed.' },
    {
      kind: 'prices',
      label: 'Prices don’t match',
      done: 'You reported that prices don’t match.',
    },
  ];
  return (
    <View className="mb-4 gap-2">
      <Button
        variant="link"
        size="sm"
        className="self-start px-0"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((shown) => !shown)}
      >
        <Text>{t('Something wrong here?')}</Text>
      </Button>
      {open && signIn ? (
        <View className="gap-2">
          <Text className="text-sm text-muted-foreground">{t(SIGN_IN)}</Text>
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onPress={() => navigation.open('/identity-settings')}
          >
            <Text>{t('Backup & sync')}</Text>
          </Button>
        </View>
      ) : open ? (
        <View className="gap-2">
          <Text className="text-sm text-muted-foreground">
            {t('Report from the bar. Several reports send it for review.')}
          </Text>
          {choices.map((choice) =>
            data.mine[choice.kind] ? (
              <View key={choice.kind} className="flex-row flex-wrap items-center gap-x-3">
                <Text accessibilityLiveRegion="polite" className="shrink text-sm">
                  {t(choice.done)}
                </Text>
                <Button
                  variant="link"
                  size="sm"
                  className="min-w-11 px-1"
                  disabled={busy !== null}
                  onPress={() => void act(choice.kind, true)}
                >
                  <Text>{t('Undo')}</Text>
                </Button>
              </View>
            ) : (
              <Button
                key={choice.kind}
                variant="outline"
                size="sm"
                className="self-start"
                disabled={busy !== null}
                onPress={() => void act(choice.kind, false)}
              >
                <Text>{t(busy === choice.kind ? 'Checking location…' : choice.label)}</Text>
              </Button>
            ),
          )}
          {error ? (
            <Text accessibilityRole="alert" className="text-sm text-destructive">
              {t(error)}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
