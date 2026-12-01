import { useRef, useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import CircleCheck from 'lucide-react-native/icons/circle-check';
import DoorClosed from 'lucide-react-native/icons/door-closed';
import Tag from 'lucide-react-native/icons/tag';
import TriangleAlert from 'lucide-react-native/icons/triangle-alert';
import { api } from '../../convex/_generated/api';
import type { Offer, Venue } from '@/lib/domain';
import { useTranslation } from '@/lib/language';
import { getPriceCheckInPosition } from '@/lib/location';
import { checkNearVenue } from '@/lib/price-proposals';
import { unsizedPricesForDisplay } from '@/lib/serving-evidence';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { PlanOptions } from './plan-options';
import { PriceProposal } from './price-proposal';
import { Button } from './ui/button';
import { Icon } from './ui/icon';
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
    <View
      accessibilityRole="alert"
      className="mt-4 flex-row gap-3 rounded-xl border border-warning/60 bg-warning/10 p-4"
    >
      <Icon as={TriangleAlert} size={22} className="mt-0.5 text-warning" />
      <View className="min-w-0 flex-1 gap-1">
        <Text className="text-base font-semibold">{t('This bar may be closed')}</Text>
        <Text className="text-sm">
          {t('Several people reported it closed in the last two weeks. Check before you go.')}
        </Text>
      </View>
    </View>
  );
}

/** One choice in the dialog: an icon, what happened and a short explanation. */
function Choice({
  icon,
  label,
  detail,
  onPress,
  disabled,
  trailing,
}: {
  icon: typeof Tag;
  label: string;
  detail: string;
  onPress?: () => void;
  disabled?: boolean;
  trailing?: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled || !onPress}
      onPress={onPress}
      className="min-h-16 flex-row items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 active:bg-muted"
    >
      <Icon as={icon} size={22} className="text-primary" />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-base font-semibold">{label}</Text>
        <Text className="text-sm text-muted-foreground">{detail}</Text>
      </View>
      {trailing ??
        (onPress ? <Icon as={ChevronRight} size={20} className="text-muted-foreground" /> : null)}
    </Pressable>
  );
}

/**
 * "Something wrong here?" opens one dialog for correcting a venue from the
 * spot. "A price is wrong" continues to the price form (no account needed).
 * "The bar is closed" needs a Google or Apple account and coordinates in the
 * server's venue index; guests are pointed to Backup & sync without a location
 * request, and the choice is left out while the server cannot place the venue.
 */
export function VenueReportAction({ venue, offer }: { venue: Venue; offer?: Offer }) {
  const { t } = useTranslation();
  const { backend } = useSocial();
  const navigation = useAppNavigation();
  const summary = useSocialQuery(api.venueReports.summary, { venueId: venue.id });
  const [step, setStep] = useState<'closed' | 'menu' | 'price' | 'sent'>('closed');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const locked = useRef(false);
  const data = backend ? summary.data : undefined;
  const hasPrice = !!offer || unsizedPricesForDisplay(venue).length > 0;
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
  function close() {
    setStep('closed');
    setError('');
  }
  const signIn = data?.reporting === 'sign-in' || error === SIGN_IN;
  const priceStep = step === 'price' || step === 'sent';

  let closedChoice: ReactNode = null;
  if (data && data.reporting !== 'unavailable') {
    if (data.mine)
      closedChoice = (
        <Choice
          icon={CircleCheck}
          label={t('You reported that the bar is closed.')}
          detail={t('Three reports within two weeks warn others.')}
          trailing={
            <Button
              variant="link"
              size="sm"
              className="min-w-11 px-1"
              disabled={busy}
              onPress={() => void act(true)}
            >
              <Text>{t('Undo')}</Text>
            </Button>
          }
        />
      );
    else if (signIn)
      closedChoice = (
        <View className="gap-2 rounded-xl border border-border p-4">
          <View className="flex-row items-center gap-3">
            <Icon as={DoorClosed} size={22} className="text-muted-foreground" />
            <Text className="min-w-0 flex-1 text-base font-semibold text-muted-foreground">
              {t('The bar is closed')}
            </Text>
          </View>
          <Text className="text-sm text-muted-foreground">{t(SIGN_IN)}</Text>
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onPress={() => {
              close();
              navigation.open('/identity-settings');
            }}
          >
            <Text>{t('Backup & sync')}</Text>
          </Button>
        </View>
      );
    else
      closedChoice = (
        <Choice
          icon={DoorClosed}
          label={t('The bar is closed')}
          detail={t(busy ? 'Checking location…' : 'Three reports within two weeks warn others.')}
          disabled={busy}
          onPress={() => void act(false)}
        />
      );
  }

  return (
    <View className="mb-4">
      <Button
        variant="link"
        size="sm"
        className="self-start px-0"
        accessibilityState={{ expanded: step !== 'closed' }}
        onPress={() => setStep('menu')}
      >
        <Text>{t('Something wrong here?')}</Text>
      </Button>
      {step !== 'closed' && (
        <PlanOptions
          title={t(
            step === 'sent'
              ? 'Sent for review'
              : step === 'price'
                ? 'What does it cost?'
                : 'Something wrong here?',
          )}
          close={close}
          back={
            step === 'price'
              ? { label: t('Back to Something wrong here?'), onPress: () => setStep('menu') }
              : undefined
          }
        >
          {priceStep ? (
            <PriceProposal
              venue={venue}
              offer={offer}
              autoStart
              onSent={() => setStep('sent')}
              onDone={close}
            />
          ) : (
            <View className="gap-3 px-2 pb-2">
              <Text className="text-sm text-muted-foreground">
                {t('Report from the bar. Reports are reviewed before the listing changes.')}
              </Text>
              {closedChoice}
              {error && !signIn ? (
                <Text accessibilityRole="alert" className="text-sm text-destructive">
                  {t(error)}
                </Text>
              ) : null}
              <Choice
                icon={Tag}
                label={t(hasPrice ? 'A price is wrong' : 'Add the price')}
                detail={t('Send the price you see for review.')}
                onPress={() => {
                  setError('');
                  setStep('price');
                }}
              />
            </View>
          )}
        </PlanOptions>
      )}
    </View>
  );
}
