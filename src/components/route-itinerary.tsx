import { useCurrency } from '@/lib/currency-context';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Separator } from '@/components/ui/separator';
import { Text } from '@/components/ui/text';
import { offerTermsLabel } from '@/lib/offer-terms';
import { perHalf } from '@/lib/domain';
import { isEstimatedPrice, priceLabel, comparisonPriceLabel } from '@/lib/price-estimates';
import { PriceEstimateNote } from './price-estimate-note';
import { VenueAccessNote } from './venue-access-note';
import { useTranslation } from '@/lib/language';
import { routeEndsAtStops, type RoutePlace, type RoutePlan } from '@/lib/routes';
import X from 'lucide-react-native/icons/x';
import { Pressable, View } from 'react-native';

export function RouteSummary({ plan, currency }: { plan: RoutePlan; currency?: string }) {
  const { t, number } = useTranslation();
  const { format } = useCurrency();
  const barToBar = routeEndsAtStops(plan);
  const totals = new Map<string | undefined, number>();
  for (const stop of plan.stops) {
    const source = stop.offer.currency || currency;
    totals.set(source, (totals.get(source) || 0) + stop.offer.price);
  }
  if (!totals.size) totals.set(currency, 0);
  const estimatedTotal = plan.stops.some((stop) => isEstimatedPrice(stop.offer));
  return (
    <View className="gap-2">
      <Text accessibilityRole="header" className="text-base font-semibold">
        {t('Your route')}
      </Text>
      <Card className="flex-row justify-between gap-2 p-3">
        <View className="flex-1 gap-1">
          <Text className="text-base font-semibold">
            {Math.ceil(plan.walk.duration / 60)} {t('min')}
          </Text>
          <Text className="text-xs text-muted-foreground">
            {number(plan.walk.distance / 1000)} km {t('walking')}
          </Text>
        </View>
        <View className="flex-1 gap-1">
          <Text className="text-base font-semibold">{plan.stops.length}</Text>
          <Text className="text-xs text-muted-foreground">{t('Beer stops')}</Text>
        </View>
        <View className="flex-1 gap-1">
          <Text className="text-base font-semibold">
            {estimatedTotal ? '≈ ' : ''}
            {[...totals]
              .map(([source, amount]) =>
                source ? format(amount, source) : number(amount) + ' ' + t('Currency unavailable'),
              )
              .join(' + ')}
          </Text>
          <Text className="text-xs text-muted-foreground">{t('Beer total')}</Text>
          {estimatedTotal && (
            <Text className="text-xs text-muted-foreground">{t('Estimated price')}</Text>
          )}
        </View>
      </Card>
      <Text className="text-xs text-muted-foreground">
        {!barToBar && (
          <>
            +{Math.ceil(Math.max(0, plan.walk.duration - plan.direct.duration) / 60)}{' '}
            {t('min extra walking')} ·{' '}
          </>
        )}
        {t('Walking time excludes stops')}
      </Text>
      {plan.stops.length < plan.requestedStops && (
        <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">
          {barToBar
            ? t('Fewer bars fit within your limits.')
            : plan.stops.length
              ? t('Fewer stops fit. Allow more walking time.')
              : t('No stops fit. Allow more walking time.')}
        </Text>
      )}
    </View>
  );
}

export function RouteItinerary({
  plan,
  currency,
  onStop,
  onDismiss,
  dismissDisabled,
  barToBar = routeEndsAtStops(plan),
}: {
  plan: RoutePlan;
  currency?: string;
  onStop: (venueId: string, offerId: string) => void;
  onDismiss: (venueId: string) => void;
  dismissDisabled?: boolean;
  /** Pass the full plan's shape when `plan` hides dismissed stops. */
  barToBar?: boolean;
}) {
  const { t, number, locale } = useTranslation();
  const { format } = useCurrency();
  const amount = (value: number, source?: string) =>
    source ? format(value, source) : number(value) + ' ' + t('Currency unavailable');
  return (
    <Card className="gap-0 px-3 py-1">
      {!barToBar && <Endpoint label="A" place={plan.start} />}
      {plan.stops.map((stop, i) => (
        <View key={stop.venue.id}>
          {(!barToBar || i > 0) && <Separator />}
          <View className="flex-row items-start gap-3 py-3">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('Route stop ') + (i + 1) + ': ' + stop.venue.name}
              className="min-h-11 min-w-0 flex-1 flex-row items-start gap-2"
              onPress={() => onStop(stop.venue.id, stop.offer.id)}
            >
              <View className="h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary">
                <Text className="text-xs font-semibold text-primary-foreground">{i + 1}</Text>
              </View>
              <View className="min-w-0 flex-1 gap-1">
                <Text numberOfLines={2} className="text-sm font-semibold">
                  {stop.venue.name}
                </Text>
                <Text numberOfLines={1} className="text-xs text-muted-foreground">
                  {stop.offer.beer} · {number(stop.offer.ml / 1000)} L
                </Text>
                {!barToBar && stop.offer.ml !== 500 && (
                  <Text className="text-xs text-muted-foreground">
                    {t('Pay')}{' '}
                    {priceLabel(
                      stop.offer,
                      amount(stop.offer.price, stop.offer.currency || currency),
                    )}{' '}
                    {t('for')} {number(stop.offer.ml / 1000)} L
                  </Text>
                )}
                {(stop.offer.currency || currency) && (
                  <PriceEstimateNote
                    offer={stop.offer}
                    currency={(stop.offer.currency || currency)!}
                  />
                )}
                <VenueAccessNote venue={stop.venue} />
                {!!offerTermsLabel(stop.offer.condition, t, locale) && (
                  <Text className="text-xs text-muted-foreground">
                    {offerTermsLabel(stop.offer.condition, t, locale)}
                  </Text>
                )}
                <Text numberOfLines={1} className="text-xs text-muted-foreground">
                  {stop.venue.address}
                </Text>
              </View>
            </Pressable>
            {/* Price and Dismiss share one right-aligned column beside the stop. */}
            <View className="shrink-0 items-end gap-2">
              <View className="items-end">
                <Text numberOfLines={1} className="text-sm font-semibold">
                  {barToBar
                    ? amount(stop.offer.price, stop.offer.currency || currency)
                    : comparisonPriceLabel(
                        stop.offer,
                        amount(perHalf(stop.offer), stop.offer.currency || currency),
                      )}
                </Text>
                {!barToBar && (
                  <Text className="text-xs text-muted-foreground">/ {number(0.5)} L</Text>
                )}
              </View>
              <Button
                variant="outline"
                size="sm"
                disabled={dismissDisabled}
                accessibilityLabel={t('Dismiss %{name} and replan route', {
                  name: stop.venue.name,
                })}
                onPress={() => onDismiss(stop.venue.id)}
              >
                <Icon as={X} size={14} className="text-muted-foreground" />
                <Text>{t('Dismiss')}</Text>
              </Button>
            </View>
          </View>
        </View>
      ))}
      <Separator />
      {!barToBar && <Endpoint label="B" place={plan.end} />}
    </Card>
  );
}

function Endpoint({ label, place }: { label: string; place: RoutePlace }) {
  const { t } = useTranslation();
  return (
    <View className="min-h-11 flex-row items-center gap-2 py-2">
      <View className="h-6 w-6 items-center justify-center rounded-full bg-secondary">
        <Text className="text-xs font-semibold text-secondary-foreground">{label}</Text>
      </View>
      <Text className="min-w-0 flex-1 text-sm">
        {['gps', 'my-position'].includes(place.id) || place.id.startsWith('pin-')
          ? t(place.name)
          : place.name}
      </Text>
    </View>
  );
}
