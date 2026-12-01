import { useRef, useState } from 'react';
import { View } from 'react-native';
import { api } from '../../convex/_generated/api';
import type { Offer, Venue } from '@/lib/domain';
import { useTranslation } from '@/lib/language';
import { getPriceCheckInPosition } from '@/lib/location';
import { checkNearVenue } from '@/lib/price-proposals';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { PriceProposal } from './price-proposal';
import { Button } from './ui/button';
import { Card } from './ui/card';
import { Text } from './ui/text';

const SIGN_IN = 'Continue with Google or Apple in Backup & sync to report that a bar is closed.';

/**
 * Shown when several people recently reported this bar closed from the spot.
 * The catalogue stays the authority until a reviewer confirms; this only warns.
 */
export function VenueReportNotice({ venueId }: { venueId: string }) {
  const { t } = useTranslation();
  const summary = useSocialQuery(api.venueReports.summary, { venueId });
  if (!summary.data?.closed) return null;
  return (
    <Card className="mt-4 p-4" accessibilityRole="alert">
      <Text className="text-sm font-medium">
        {t('Several people report this bar may be closed. Check before you go.')}
      </Text>
    </Card>
  );
}

/**
 * "Something wrong here?": the one place to correct a venue from the spot.
 * A price goes through the price proposal form (no account needed). "The bar
 * is closed" needs a Google or Apple account and coordinates in the server's
 * venue index; guests are pointed to Backup & sync without a location request,
 * and the choice is left out while the server cannot place the venue.
 */
export function VenueReportAction({ venue, offer }: { venue: Venue; offer?: Offer }) {
  const { t } = useTranslation();
  const { backend } = useSocial();
  const navigation = useAppNavigation();
  const summary = useSocialQuery(api.venueReports.summary, { venueId: venue.id });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const locked = useRef(false);
  const data = backend ? summary.data : undefined;
  async function act(undo: boolean) {
    if (!backend || locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      if (undo) await backend.mutation(api.venueReports.withdraw, { venueId: venue.id });
      else {
        const position = await getPriceCheckInPosition();
        checkNearVenue(venue, position, undefined, 'Move closer to the bar to report it.');
        await backend.mutation(api.venueReports.report, { venueId: venue.id, position });
      }
    } catch (value) {
      setError(value instanceof Error ? value.message : 'Could not connect');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  const signIn = data?.reporting === 'sign-in' || error === SIGN_IN;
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
      {open ? (
        <View className="gap-3">
          <Text className="text-sm text-muted-foreground">
            {t('Report from the bar. Reports are reviewed before the listing changes.')}
          </Text>
          {!data || data.reporting === 'unavailable' ? null : data.mine ? (
            <View className="flex-row flex-wrap items-center gap-x-3">
              <Text accessibilityLiveRegion="polite" className="shrink text-sm">
                {t('You reported that the bar is closed.')}
              </Text>
              <Button
                variant="link"
                size="sm"
                className="min-w-11 px-1"
                disabled={busy}
                onPress={() => void act(true)}
              >
                <Text>{t('Undo')}</Text>
              </Button>
            </View>
          ) : signIn ? (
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
          ) : (
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              disabled={busy}
              onPress={() => void act(false)}
            >
              <Text>{t(busy ? 'Checking location…' : 'The bar is closed')}</Text>
            </Button>
          )}
          {error && !signIn ? (
            <Text accessibilityRole="alert" className="text-sm text-destructive">
              {t(error)}
            </Text>
          ) : null}
          <PriceProposal venue={venue} offer={offer} />
        </View>
      ) : null}
    </View>
  );
}
